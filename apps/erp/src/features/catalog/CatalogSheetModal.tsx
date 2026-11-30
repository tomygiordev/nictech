import React, { useEffect, useId, useRef, useState } from "react";
import { Package } from "lucide-react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Field, FormError } from "../../components/erp/FormFeedback";
import { SearchableMultiSelect } from "../../components/erp/SearchableMultiSelect";
import { ConfirmDialog, Modal } from "../../components/erp/WorkspaceUi";
import { CatalogTypesManagement } from "./CatalogTypesManagement";
import { loadCatalogTypes, type CatalogType } from "./catalogTypesApi";
import {
  calculateCosts,
  generateInternalEan,
  prorateShippingShares,
} from "./catalogCalculations";
import { toUserMessage } from "../../lib/errors";
import { supabase, type CatalogSheetPayload } from "../../lib/supabase";
import {
  type DbCatalogProduct,
  type MasterBrand,
  type MasterCategory,
  type MasterModel,
  type MasterLocation,
  getActiveBarcode,
  getErrorMessage,
} from "./schemas";
import {
  createCatalogSheetSchema,
  checklistLabels,
  getSellableLocations,
  hasInitialStockEntry,
  isZeroStockCost,
  suggestCatalogName,
  type CatalogSheetValues,
} from "./sheetSchema";

type Color = { id: string; name: string };
type Variant = NonNullable<CatalogSheetPayload["variants"]>[number];
type Media = NonNullable<CatalogSheetPayload["media"]>[number] & {
  file?: File;
};
type SheetProduct = DbCatalogProduct & {
  sheet_template?: "celular" | "accesorio" | "funda" | "generic";
  web_status?: "draft" | "published" | "paused";
  public_description?: string | null;
  internal_description?: string | null;
  tags?: string[];
  condition?: "nuevo" | "usado" | "reacondicionado" | null;
  capacity?: string | null;
  media_initialized?: boolean;
  sheet_fields_initialized?: boolean;
};
interface Props {
  isOpen: boolean;
  onClose: () => void;
  product: SheetProduct | null;
  categories: MasterCategory[];
  brands: MasterBrand[];
  models: MasterModel[];
  locations?: MasterLocation[];
  onSuccess: (message: string) => void;
  onMastersChanged?: () => void;
}
const empty: CatalogSheetValues = {
  isNew: true,
  template: "accesorio",
  typeId: "",
  attributeValues: {},
  name: "",
  category: "",
  brand: "",
  model: "",
  cost: "",
  costComponents: [],
  supplierCode: "",
  secondaryCode: "",
  supplierId: "",
  price: "0",
  description: "",
  internalDescription: "",
  initialStock: [],
  publicName: "",
  tags: "",
  capacity: "",
  condition: "",
};
const dbMessage = (err: unknown) => {
  const raw = getErrorMessage(err, "No se pudo completar la operación.");
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String(err.code)
      : "";
  return /^(PGRST202|PGRST205|42703|42883|42P01)$/.test(code) ||
    /schema cache|does not exist|column .* does not exist/i.test(raw)
    ? "La ficha nueva requiere actualizar la base."
    : toUserMessage(err, "No se pudo completar la operación. Reintentá.");
};

const hasInvalidOwnPrice = (variant: Variant) => {
  if (variant.final_price_mode !== "own") return false;
  const price = variant.final_price_ars;
  return price == null || price < 0 || !Number.isFinite(price)
    || Math.abs(price * 100 - Math.round(price * 100)) > 0.000001;
};

export const CatalogSheetModal: React.FC<Props> = ({
  isOpen,
  onClose,
  product,
  categories,
  brands,
  models,
  locations = [],
  onSuccess,
  onMastersChanged,
}) => {
  const formId = useId();
  const sellableLocations = getSellableLocations(locations);
  const defaultLocationId = sellableLocations.length === 1 ? sellableLocations[0].id : "";
  const form = useForm<CatalogSheetValues>({
    resolver: zodResolver(createCatalogSheetSchema(sellableLocations.map((location) => location.id))),
    defaultValues: empty,
    shouldFocusError: true,
  });
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    unregister,
    reset,
    formState: { errors, dirtyFields, submitCount },
  } = form;
  const { fields: costFields, append: addCost, remove: removeCost } = useFieldArray({
    control: form.control, name: "costComponents",
  });
  const template = watch("template");
  const typeId = watch("typeId");
  const [catalogTypes, setCatalogTypes] = useState<CatalogType[]>([]);
  const [manageTypes, setManageTypes] = useState(false);
  const selectedType = catalogTypes.find((item) => item.id === typeId) ?? catalogTypes.find((item) =>
    item.code === `SHEET-${template.toUpperCase()}`
      && (!product || product.product_type_id === item.id || Boolean(dirtyFields.template) || Boolean(dirtyFields.typeId)),
  );
  const cost = watch("cost");
  const price = watch("price");
  const costComponents = watch("costComponents");
  const [costComponentsDirty, setCostComponentsDirty] = useState(false);
  const [shipping, setShipping] = useState("");
  const [shippingUnits, setShippingUnits] = useState("1");
  const shippingProration = shipping.trim()
    ? prorateShippingShares(Number(shipping), Number(shippingUnits))
    : null;
  const [suppliers, setSuppliers] = useState<
    Array<{ id: string; display_name: string; is_active: boolean }>
  >([]);
  const [previousCost, setPreviousCost] = useState<number | null>(null);
  const [previousDirectCost, setPreviousDirectCost] = useState<number | null>(null);
  const effectiveDirectCost = product && cost.trim() === ""
    ? (previousDirectCost ?? 0)
    : (Number(cost) || 0);
  const costTotals = calculateCosts(
    effectiveDirectCost,
    costComponents.map((item) => Number(item.amount) || 0),
    Number(price) || 0,
  );
  const [hasSales, setHasSales] = useState(false);
  const [baseBarcode, setBaseBarcode] = useState("");
  const [baseBarcodeDirty, setBaseBarcodeDirty] = useState(false);
  const [pendingValues, setPendingValues] = useState<CatalogSheetValues | null>(null);
  const [changes, setChanges] = useState<string[]>([]);
  const brand = watch("brand");
  const model = watch("model");
  const capacity = watch("capacity");
  const initialStock = watch("initialStock");
  const [nameEdited, setNameEdited] = useState(false);
  const barcodeInputs = useRef<Array<HTMLInputElement | null>>([]);
  const [colors, setColors] = useState<Color[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [variantsDirty, setVariantsDirty] = useState(false);
  const [media, setMedia] = useState<Media[]>([]);
  const [mediaDirty, setMediaDirty] = useState(false);
  const [compatible, setCompatible] = useState<string[]>([]);
  const [compatibleDirty, setCompatibleDirty] = useState(false);
  const [customWeb, setCustomWeb] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [stockEnabled, setStockEnabled] = useState(false);
  const [selectedColor, setSelectedColor] = useState("");
  const [newCode, setNewCode] = useState("");
  const [confirmRecode, setConfirmRecode] = useState(false);
  const [newColor, setNewColor] = useState("");
  const [sharedStockCost, setSharedStockCost] = useState("");
  const editedStockCosts = useRef(new Set<string>());
  // El formulario se reinicia solo al abrir o cambiar de producto (por id): si la
  // lista se recarga y llega un objeto nuevo del mismo producto, no se pierde lo editado.
  const productRef = useRef(product);
  productRef.current = product;
  const loadedUpdatedAt = useRef<string | null>(product?.updated_at ?? null);
  const productId = product?.id ?? null;
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    const product = productRef.current;
    loadedUpdatedAt.current = product?.updated_at ?? null;
    reset(
      product
        ? {
            isNew: false,
            template: product.sheet_template ?? "accesorio",
            typeId: product.product_type_id ?? "",
            attributeValues: product.type_attributes ?? {},
            name: product.internal_name,
            category: product.category_id ?? "",
            brand: product.brand_id ?? "",
            model: product.model_id ?? "",
            cost: "",
            costComponents: [],
            supplierCode: product.supplier_code ?? "",
            secondaryCode: product.secondary_code ?? "",
            supplierId: product.preferred_supplier_id ?? "",
            price: String(product.base_sale_price),
            description: product.public_description ?? "",
            internalDescription: product.internal_description ?? "",
            initialStock: [],
            publicName: product.public_name ?? "",
            tags: (product.tags ?? []).join(", "),
            capacity: product.capacity ?? "",
            condition: product.condition ?? "",
          }
        : empty,
    );
    setCustomWeb(Boolean(product?.public_name));
    setNameEdited(Boolean(product));
    setVariantsDirty(false);
    setMediaDirty(false);
    setCompatibleDirty(false);
    setError(null);
    setMissing([]);
    setSelectedColor("");
    setStockEnabled(!product);
    setNewCode("");
    setNewColor("");
    setCostComponentsDirty(false);
    setShipping("");
    setShippingUnits("1");
    setPreviousCost(null);
    setPreviousDirectCost(null);
    setHasSales(false);
    setBaseBarcode(
      getActiveBarcode(product?.product_identifiers?.filter((item) => item.variant_id === null)),
    );
    setBaseBarcodeDirty(false);
    setPendingValues(null);
    setSharedStockCost("");
    editedStockCosts.current.clear();
    setConfirmRecode(false);
    setLoadFailed(false);
    setVariants(
      (product?.product_variants ?? []).map((v) => ({
        id: v.id,
        code: v.code,
        name: v.name,
        barcode: getActiveBarcode(v.product_identifiers) || null,
        color_id: v.color_id ?? null,
        is_active: v.is_active,
        final_price_mode: v.final_price_ars == null ? "inherit" : "own",
        final_price_ars: v.final_price_ars ?? null,
      })),
    );
    setMedia([]);
    setCompatible([]);
    setLoading(true);
    const load = async () => {
      try {
        const colorResult = await supabase
          .from("colors")
          .select("id,name")
          .eq("is_active", true)
          .order("name");
        if (colorResult.error) throw colorResult.error;
        const loadedTypes = await loadCatalogTypes();
        if (alive) {
          setCatalogTypes(loadedTypes);
          if (product && product.sheet_template !== "generic"
            && !loadedTypes.some((type) => type.id === product.product_type_id && type.sheet_template === product.sheet_template
              && !type.code?.startsWith("SHEET-"))) {
            setValue("typeId", "");
          }
        }
        const supplierResult = await supabase.rpc("list_catalog_suppliers");
        if (supplierResult.error) throw supplierResult.error;
        if (alive) setSuppliers(supplierResult.data ?? []);
        let loadedMedia: Media[] = [];
        let loadedModels: string[] = [];
        if (product) {
          const [mediaResult, modelResult] = await Promise.all([
            supabase
              .from("product_media")
              .select(
                "id,variant_id,storage_path,sort_order,is_primary,alt_text",
              )
              .eq("product_id", product.id)
              .eq("is_active", true)
              .order("sort_order"),
            supabase
              .from("product_compatible_models")
              .select("model_id")
              .eq("product_id", product.id)
              .eq("is_active", true),
          ]);
          if (mediaResult.error) throw mediaResult.error;
          if (modelResult.error) throw modelResult.error;
          const [componentResult, costResult, salesResult] = await Promise.all([
            supabase
              .from("product_cost_components")
              .select("concept,amount")
              .eq("product_id", product.id)
              .eq("is_active", true),
            supabase.rpc("get_catalog_sheet_cost", { p_product_id: product.id }),
            supabase.rpc("product_has_sales", { product_id: product.id }),
          ]);
          if (componentResult.error) throw componentResult.error;
          if (costResult.error) throw costResult.error;
          const components = (componentResult.data ?? []).map((item) => ({
            concept: item.concept,
            amount: String(item.amount),
          }));
          if (alive) {
            setValue("costComponents", components);
            setHasSales(!salesResult.error && salesResult.data === true);
            const costData = costResult.data as
              | number
              | { direct_cost?: number; effective_cost?: number }
              | null;
            if (costData && typeof costData === "object") {
              const directCost = Number(costData.direct_cost ?? 0);
              const effectiveCost = Number(costData.effective_cost ?? directCost);
              setPreviousCost(effectiveCost);
              setPreviousDirectCost(directCost);
              setValue("cost", String(directCost));
            } else if (typeof costData === "number") {
              setPreviousCost(costData);
              setPreviousDirectCost(costData);
              setValue("cost", String(costData));
            }
          }
          loadedMedia = mediaResult.data ?? [];
          loadedModels = (modelResult.data ?? []).map((item) => item.model_id);
        }
        if (alive) {
          setColors(colorResult.data ?? []);
          setMedia(loadedMedia);
          setCompatible(loadedModels);
        }
      } catch (err) {
        if (alive) {
          setError(dbMessage(err));
          setLoadFailed(true);
        }
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [isOpen, productId, reset, setValue]);
  useEffect(() => {
    if (!isOpen || product || nameEdited) return;
    setValue(
      "name",
      suggestCatalogName(
        template === "celular"
          ? "Celular"
          : template === "funda"
            ? "Funda"
            : template === "generic" ? selectedType?.name ?? "Producto" : "Accesorio",
        brands.find((item) => item.id === brand)?.name,
        models.find((item) => item.id === model)?.name,
        capacity,
      ),
      { shouldDirty: true },
    );
  }, [
    isOpen,
    product,
    nameEdited,
    template,
    selectedType?.name,
    brand,
    model,
    capacity,
    brands,
    models,
    setValue,
  ]);
  const changeVariant = (index: number, patch: Partial<Variant>) => {
    setVariants((old) =>
      old.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
    setVariantsDirty(true);
  };
  const addColor = () => {
    const color = colors.find((item) => item.id === selectedColor);
    if (!color || variants.some((item) => item.color_id === color.id)) {
      setError("Elegí un color que todavía no esté agregado.");
      return;
    }
    setError(null);
    setVariants((old) => [
      ...old,
      {
        code: `COL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        name: color.name,
        color_id: color.id,
        final_price_mode: "inherit",
        is_active: true,
      },
    ]);
    setVariantsDirty(true);
    setSelectedColor("");
    requestAnimationFrame(() =>
      barcodeInputs.current[variants.length]?.focus(),
    );
  };
  const createColor = async () => {
    const name = newColor.trim().replace(/\s+/g, " ");
    if (!name || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await supabase.rpc("save_catalog_color", { p_name: name });
      if (result.error) throw result.error;
      setColors((old) =>
        [...old, result.data].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setSelectedColor(result.data.id);
      setNewColor("");
    } catch (err) {
      setError(dbMessage(err));
    } finally {
      setSaving(false);
    }
  };
  const save = async (values: CatalogSheetValues) => {
    if (saving || loading) return;
    if (
      values.template === "celular" &&
      (!product ||
        dirtyFields.model ||
        dirtyFields.brand ||
        dirtyFields.template) &&
      !models.some(
        (model) => model.id === values.model && model.brand_id === values.brand,
      )
    ) {
      form.setError(
        "model",
        { message: "Elegí un modelo de la marca seleccionada." },
        { shouldFocus: true },
      );
      return;
    }
    setError(null);
    if (variantsDirty && variants.some(hasInvalidOwnPrice)) return;
    if (values.template === "generic" && !selectedType) { setError("Elegí un tipo válido."); return; }
    if (selectedType) {
      for (const attr of selectedType.product_type_attributes.filter((item) => item.is_active)) {
        const value = values.attributeValues[attr.key];
        if (attr.required && (value === undefined || value === "")) { setError(`Completá ${attr.label}.`); return; }
        if (attr.kind === "number" && value !== undefined && value !== "" && !Number.isFinite(Number(value))) {
          setError(`Ingresá un número válido para ${attr.label}.`); return;
        }
      }
    }
    setSaving(true);
    try {
      const payload: CatalogSheetPayload = product ? { id: product.id } : {};
      if (!product || dirtyFields.name) payload.internal_name = values.name;
      if (!product || dirtyFields.category)
        payload.category_id = values.category;
      if (!product || dirtyFields.brand) payload.brand_id = values.brand;
      if (!product || dirtyFields.template || dirtyFields.typeId)
        payload.sheet_template = values.template;
      if (selectedType) {
        payload.product_type_id = selectedType.id;
        payload.type_attributes = Object.fromEntries(
          (selectedType?.product_type_attributes ?? []).filter((attr) => attr.is_active).flatMap((attr) => {
            const value = values.attributeValues[attr.key];
            if (value === "" || value === undefined) return [];
            return [[attr.key, attr.kind === "number" ? Number(value) : value]];
          }),
        );
      }
      if (!product || dirtyFields.model || dirtyFields.template)
        payload.model_id = values.template === "celular" ? values.model : null;
      if (!product || dirtyFields.price)
        payload.base_sale_price = Number(values.price);
      const hasDirectCostUpdate =
        !product || (Boolean(dirtyFields.cost) && values.cost.trim() !== "");
      if (hasDirectCostUpdate || costComponentsDirty) {
        if (!product || values.cost.trim() !== "") {
          payload.direct_cost = Number(values.cost);
        }
        payload.cost_components = values.costComponents.map((item) => ({
          concept: item.concept,
          amount: Number(item.amount),
        }));
      }
      if (baseBarcodeDirty) payload.barcode = baseBarcode.trim() || null;
      if (!product || dirtyFields.supplierCode)
        payload.supplier_code = values.supplierCode.trim() || null;
      if (!product || dirtyFields.secondaryCode)
        payload.secondary_code = values.secondaryCode.trim() || null;
      if (!product || dirtyFields.supplierId)
        payload.preferred_supplier_id = values.supplierId || null;
      if (!product || dirtyFields.internalDescription)
        payload.internal_description = values.internalDescription?.trim() || null;
      if (stockEnabled) {
        const stock = (values.initialStock ?? []).flatMap((line, index) => {
          const variant = variants[index];
          if (!line || !hasInitialStockEntry(line) || !variant || variant.is_active === false) return [];
          return [{
            variant_code: variant.code,
            quantity: Number(line.quantity),
            location_id: line.locationId || defaultLocationId,
            unit_cost: Number(line.unitCost),
          }];
        });
        if (stock.length) payload.initial_stock = stock;
      }
      if (!product || dirtyFields.description)
        payload.public_description = values.description.trim() || null;
      if (!product || dirtyFields.publicName)
        payload.public_name = customWeb
          ? values.publicName.trim() || null
          : null;
      if (!product || dirtyFields.tags)
        payload.tags = values.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean);
      if (!product || dirtyFields.capacity)
        payload.capacity = values.capacity.trim() || null;
      if (!product || dirtyFields.condition)
        payload.condition = values.condition || null;
      if (
        compatibleDirty ||
        (dirtyFields.template && values.template === "celular")
      )
        payload.compatible_model_ids =
          values.template === "celular" ? [] : compatible;
      if (variantsDirty) payload.variants = variants;
      if (!product && !mediaDirty) payload.media = [];
      if (mediaDirty) {
        const uploaded: NonNullable<CatalogSheetPayload["media"]> = [];
        for (const [index, item] of media.entries()) {
          let path = item.storage_path;
          if (item.file) {
            const ext =
              item.file.name
                .split(".")
                .pop()
                ?.replace(/[^a-zA-Z0-9]/g, "")
                .toLowerCase() || "jpg";
            const objectPath = `erp/${crypto.randomUUID()}.${ext}`;
            const result = await supabase.storage
              .from("product_images")
              .upload(objectPath, item.file, { contentType: item.file.type });
            if (result.error)
              throw new Error(
                `No se pudo subir ${item.file.name}. Reintentá o elegí otra foto.`,
              );
            path = supabase.storage
              .from("product_images")
              .getPublicUrl(objectPath).data.publicUrl;
          }
          uploaded.push({
            id: item.id,
            variant_id: item.variant_id,
            variant_code: item.variant_code,
            storage_path: path,
            sort_order: index,
            is_primary: item.is_primary,
            alt_text: item.alt_text,
          });
        }
        payload.media = uploaded;
      }
      const { error: saveError } = await supabase.rpc(
        "save_catalog_product_sheet",
        { payload, p_expected_updated_at: loadedUpdatedAt.current },
      );
      if (saveError) throw saveError;
      onSuccess(
        product
          ? (payload.initial_stock ? "Ficha y stock inicial guardados." : "Ficha guardada sin modificar existencias.")
          : "Producto creado en borrador.",
      );
      onClose();
    } catch (err) {
      setError(dbMessage(err));
    } finally {
      setSaving(false);
    }
  };
  const requestSave = (values: CatalogSheetValues) => {
    if (!product) {
      void save(values);
      return;
    }
    const changed: string[] = [];
    if (dirtyFields.price && Number(values.price) !== product.base_sale_price) {
      changed.push(`Precio: ${product.base_sale_price} → ${values.price}`);
    }
    const nextDirectCost = values.cost.trim() === ""
      ? (previousDirectCost ?? 0)
      : Number(values.cost);
    const nextCost = calculateCosts(
      nextDirectCost,
      values.costComponents.map((item) => Number(item.amount)),
      0,
    ).effective;
    const hasCostUpdate =
      (Boolean(dirtyFields.cost) && values.cost.trim() !== "") || costComponentsDirty;
    if (hasCostUpdate && previousCost !== nextCost) {
      changed.push(`Costo efectivo: ${previousCost ?? "desconocido"} → ${nextCost}`);
    }
    if (
      (dirtyFields.template && values.template !== product.sheet_template)
      || (dirtyFields.typeId && values.typeId !== (product.product_type_id ?? ""))
    ) {
      const oldType =
        catalogTypes.find((item) => item.id === product.product_type_id)?.name
        ?? product.sheet_template
        ?? "accesorio";
      const newType = selectedType?.name ?? values.template;
      changed.push(`Tipo: ${oldType} → ${newType}`);
    }
    const oldBaseBarcode = getActiveBarcode(
      product.product_identifiers?.filter((item) => item.variant_id === null),
    );
    if (baseBarcodeDirty && baseBarcode.trim() !== oldBaseBarcode) {
      changed.push(
        `Código de barras: ${oldBaseBarcode || "Sin código"} → ${baseBarcode.trim() || "Sin código"}`,
      );
    }
    for (const variant of variants) {
      const previous = product.product_variants?.find((item) => item.id === variant.id);
      const oldBarcode = getActiveBarcode(previous?.product_identifiers);
      const nextBarcode = (variant.barcode ?? "").trim();
      if (nextBarcode !== oldBarcode) {
        changed.push(
          `Código de barras ${variant.name}: ${oldBarcode || "Sin código"} → ${nextBarcode || "Sin código"}`,
        );
      }
      const prevPrice =
        previous?.final_price_ars == null ? null : Number(previous.final_price_ars);
      const nextPrice =
        variant.final_price_mode === "own" ? (variant.final_price_ars ?? null) : null;
      if (previous && prevPrice !== nextPrice) {
        const prevLabel = prevPrice == null ? "Heredado" : `$${prevPrice}`;
        const nextLabel = nextPrice == null ? "Heredado" : `$${nextPrice}`;
        changed.push(`Precio ${variant.name}: ${prevLabel} → ${nextLabel}`);
      } else if (!previous && nextPrice != null) {
        changed.push(`Precio ${variant.name}: Nuevo → $${nextPrice}`);
      }
      if (previous && (previous.is_active !== false) !== (variant.is_active !== false)) {
        const prevState = previous.is_active !== false ? "Activa" : "Inactiva";
        const nextState = variant.is_active !== false ? "Activa" : "Inactiva";
        changed.push(`Estado ${variant.name}: ${prevState} → ${nextState}`);
      }
    }
    if (!changed.length) {
      void save(values);
      return;
    }
    setChanges(changed);
    setPendingValues(values);
  };
  const generateBarcode = async (index: number) => {
    setError(null);
    try {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const candidate = generateInternalEan();
        if (baseBarcode === candidate || variants.some((variant) => variant.barcode === candidate)) continue;
        const result = await supabase.from("product_identifiers").select("id").eq("normalized_value", candidate).limit(1);
        if (result.error) throw result.error;
        if (!result.data?.length) {
          if (index === -1) { setBaseBarcode(candidate); setBaseBarcodeDirty(true); }
          else changeVariant(index, { barcode: candidate });
          return;
        }
      }
      throw new Error("No se pudo generar un código libre. Reintentá.");
    } catch (err) { setError(dbMessage(err)); }
  };
  const publish = async () => {
    if (!product || saving) return;
    if (
      Object.keys(dirtyFields).length ||
      variantsDirty ||
      mediaDirty ||
      compatibleDirty ||
      costComponentsDirty ||
      baseBarcodeDirty
    ) {
      setError("Guardá los cambios antes de publicar o pausar.");
      return;
    }
    setSaving(true);
    setError(null);
    setMissing([]);
    try {
      if (product.web_status === "published") {
        const result = await supabase.rpc("unpublish_catalog_product", {
          p_product_id: product.id,
        });
        if (result.error) throw result.error;
        onSuccess("Publicación pausada.");
        onClose();
        return;
      }
      const check = await supabase.rpc("get_catalog_publish_checklist", {
        p_product_id: product.id,
      });
      if (check.error) throw check.error;
      if (!check.data.ready) {
        setMissing(check.data.missing);
        return;
      }
      const result = await supabase.rpc("publish_catalog_product", {
        p_product_id: product.id,
      });
      if (result.error) throw result.error;
      onSuccess("Producto publicado.");
      onClose();
    } catch (err) {
      setError(dbMessage(err));
    } finally {
      setSaving(false);
    }
  };
  const recode = async () => {
    if (!product || !newCode.trim()) return;
    setConfirmRecode(false);
    setSaving(true);
    setError(null);
    try {
      const result = await supabase.rpc("recode_catalog_product", {
        p_product_id: product.id,
        p_new_code: newCode.trim(),
      });
      if (result.error) throw result.error;
      onSuccess("Código actualizado.");
      onClose();
    } catch (err) {
      setError(dbMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={() => {
          if (!saving) onClose();
        }}
        title={product ? "Ficha de producto" : "Nuevo producto"}
        subtitle={
          product
            ? `Código ${product.internal_code} · ${
                product.web_status === "published"
                  ? "Publicado"
                  : product.web_status === "paused"
                    ? "Pausado"
                    : "Borrador"
              }`
            : "Se crea en borrador. El código se asigna automáticamente."
        }
        icon={Package}
        maxWidth="760px"
        scrollBody
        footer={
          <div style={{ width: "100%", display: "grid", gap: 10 }}>
            <FormError message={error} onDismiss={() => setError(null)} />
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
                Cancelar
              </button>
              <button type="submit" form={formId} className="btn-primary" disabled={saving || loading || loadFailed}>
                {saving ? "Guardando…" : "Guardar ficha"}
              </button>
            </div>
          </div>
        }
      >
        <form
          id={formId}
          noValidate
          onSubmit={handleSubmit(requestSave, () => setError(null))}
          style={{ display: "grid", gap: 14, padding: 4 }}
        >
          {missing.length > 0 && (
            <div role="alert" style={{ color: "var(--rose-accent)" }}>
              <strong>Falta completar para publicar:</strong>
              <ul>
                {missing.map((item) => (
                  <li key={item}>{checklistLabels[item] ?? item}</li>
                ))}
              </ul>
            </div>
          )}
          {loading && <p role="status">Cargando ficha…</p>}
          <div className="erp-form-row">
            <Field label="Tipo" required error={errors.template?.message}>
              {(a11y) => (
                <select {...a11y} className="erp-form-select" required
                  value={typeId ? `${template === "generic" ? "generic" : "custom"}:${typeId}` : template}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value.startsWith("generic:") || value.startsWith("custom:")) {
                      const id = value.slice(value.indexOf(":") + 1);
                      const selected = catalogTypes.find((item) => item.id === id);
                      setValue("template", selected?.sheet_template ?? "generic", { shouldDirty: true });
                      setValue("typeId", id, { shouldDirty: true });
                    } else {
                      setValue("template", value as "celular" | "accesorio" | "funda", { shouldDirty: true });
                      setValue("typeId", "", { shouldDirty: true });
                    }
                    setValue("attributeValues", {}, { shouldDirty: true });
                  }}>
                  {(["celular", "accesorio", "funda"] as const).filter((value) =>
                    catalogTypes.length === 0 || catalogTypes.some((type) => type.code === `SHEET-${value.toUpperCase()}`))
                    .map((value) => <option key={value} value={value}>
                      {catalogTypes.find((type) => type.code === `SHEET-${value.toUpperCase()}`)?.name
                        ?? (value === "celular" ? "Celular" : value === "accesorio" ? "Accesorio" : "Funda")}
                    </option>)}
                  {catalogTypes.filter((item) => !item.code?.startsWith("SHEET-")).map((item) => <option
                    value={`${item.sheet_template === "generic" ? "generic" : "custom"}:${item.id}`} key={item.id}>{item.name}</option>)}
                </select>
              )}
            </Field>
            <Field label="Categoría" required={!product} error={errors.category?.message}>
              {(a11y) => (
                <select {...a11y} className="erp-form-select" {...register("category")} required={!product}>
                  <option value="">Elegí una categoría</option>
                  {categories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              )}
            </Field>
            <Field label="Marca" required={!product} error={errors.brand?.message}>
              {(a11y) => (
                <select {...a11y} className="erp-form-select" {...register("brand")} required={!product}>
                  <option value="">Elegí una marca</option>
                  {brands.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              )}
            </Field>
          </div>
          <button type="button" className="btn-secondary" onClick={() => setManageTypes(true)}>Gestionar tipos, categorías, marcas y modelos</button>
          {selectedType?.product_type_attributes.filter((attr) => attr.is_active)
            .sort((a, b) => a.position - b.position).map((attr) => <Field key={attr.key} label={attr.label} required={attr.required}>
              {(a11y) => <Controller control={form.control} name={`attributeValues.${attr.key}`} render={({ field }) => {
                if (attr.kind === "boolean") return <select {...a11y} className="erp-form-select" value={String(field.value ?? "")}
                  onChange={(event) => field.onChange(event.target.value === "" ? "" : event.target.value === "true")}>
                  <option value="">Elegí una opción</option><option value="true">Sí</option><option value="false">No</option>
                </select>;
                if (attr.kind === "select") return <select {...a11y} className="erp-form-select" value={String(field.value ?? "")}
                  onChange={field.onChange}><option value="">Elegí una opción</option>
                  {attr.options.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>;
                return <input {...a11y} className="erp-form-input" type={attr.kind === "number" ? "number" : "text"}
                  value={String(field.value ?? "")} onChange={field.onChange} />;
              }} />}
            </Field>)}
          {template === "celular" ? (
            <Field label="Modelo" required={!product} error={errors.model?.message}>
              {(a11y) => (
                <select {...a11y} className="erp-form-select" {...register("model")} required={!product}>
                  <option value="">Elegí un modelo</option>
                  {models.filter((m) => m.brand_id === brand).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              )}
            </Field>
          ) : (
            <Field
              label="Sirve para"
              hint={
                models.length
                  ? "Seleccioná uno o más modelos compatibles."
                  : "No hay modelos para seleccionar."
              }
            >
              {(a11y) => (
                <SearchableMultiSelect
                  {...a11y}
                  options={models.map((m) => ({
                    value: m.id,
                    label: `${brands.find((b) => b.id === m.brand_id)?.name ?? ""} ${m.name}`.trim(),
                  }))}
                  value={compatible}
                  disabled={!models.length}
                  placeholder="Buscar modelo o marca"
                  onChange={(next) => {
                    setCompatible(next);
                    setCompatibleDirty(true);
                  }}
                />
              )}
            </Field>
          )}
          <Field label="Nombre" required error={errors.name?.message}>
            {(a11y) => (
              <input
                {...a11y}
                className="erp-form-input"
                required
                {...register("name", { onChange: () => setNameEdited(true) })}
              />
            )}
          </Field>
          <button
            type="button"
            className="pag-btn"
            style={{ justifySelf: "start" }}
            onClick={() =>
              setValue(
                "name",
                suggestCatalogName(
                  template === "celular"
                    ? "Celular"
                    : template === "funda"
                      ? "Funda"
                      : template === "generic" ? selectedType?.name ?? "Producto" : "Accesorio",
                  brands.find((b) => b.id === brand)?.name,
                  models.find((m) => m.id === watch("model"))?.name,
                  watch("capacity"),
                ),
                { shouldDirty: true },
              )
            }
          >
            Usar nombre sugerido
          </button>
          <div className="erp-form-row">
            <Field
              label={product ? "Costo ARS (solo si lo actualizás)" : "Costo estimado ARS"}
              required={!product}
              error={errors.cost?.message}
            >
              {(a11y) => (
                <input {...a11y} className="erp-form-input" inputMode="decimal" {...register("cost")} required={!product} />
              )}
            </Field>
            <Field label="Precio final ARS con IVA incluido" required error={errors.price?.message}>
              {(a11y) => (
                <input {...a11y} className="erp-form-input" inputMode="decimal" {...register("price")} required />
              )}
            </Field>
          </div>
          <p>
            Costo efectivo: ${costTotals.effective.toFixed(2)} · Markup:{" "}
            {costTotals.markup?.toFixed(2) ?? "N/A"}% · Margen:{" "}
            {costTotals.margin?.toFixed(2) ?? "N/A"}%
          </p>
          <fieldset className="form-fieldset">
            <legend>Otros costos por unidad</legend>
            {costFields.map((field, index) => (
              <div className="erp-form-row" key={field.id}>
                <Field
                  label={`Concepto ${index + 1}`}
                  error={errors.costComponents?.[index]?.concept?.message}
                >
                  {(a11y) => (
                    <input
                      {...a11y}
                      className="erp-form-input"
                      {...register(`costComponents.${index}.concept`, {
                        onChange: () => setCostComponentsDirty(true),
                      })}
                    />
                  )}
                </Field>
                <Field
                  label={`Monto ${index + 1}`}
                  error={errors.costComponents?.[index]?.amount?.message}
                >
                  {(a11y) => (
                    <input
                      {...a11y}
                      className="erp-form-input"
                      inputMode="decimal"
                      {...register(`costComponents.${index}.amount`, {
                        onChange: () => setCostComponentsDirty(true),
                      })}
                    />
                  )}
                </Field>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    removeCost(index);
                    setCostComponentsDirty(true);
                  }}
                >
                  Quitar costo
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                addCost({ concept: "", amount: "" });
                setCostComponentsDirty(true);
              }}
            >
              Agregar costo
            </button>
            <div className="erp-form-row">
              <Field label="Envío total ARS">
                {(a11y) => (
                  <input
                    {...a11y}
                    className="erp-form-input"
                    value={shipping}
                    inputMode="decimal"
                    onChange={(event) => setShipping(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Unidades para prorratear">
                {(a11y) => (
                  <input
                    {...a11y}
                    className="erp-form-input"
                    value={shippingUnits}
                    inputMode="numeric"
                    onChange={(event) => setShippingUnits(event.target.value)}
                  />
                )}
              </Field>
              <button
                type="button"
                className="btn-secondary"
                disabled={!shippingProration}
                onClick={() => {
                  if (!shippingProration) return;
                  addCost({ concept: "Envío", amount: String(shippingProration.perUnit) });
                  setCostComponentsDirty(true);
                }}
              >
                Agregar envío por unidad
              </button>
              {shippingProration && shippingProration.remainder > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    addCost({
                      concept: "Envío (última unidad)",
                      amount: String(shippingProration.lastUnit),
                    });
                    setCostComponentsDirty(true);
                  }}
                >
                  Agregar última unidad (${shippingProration.lastUnit.toFixed(2)})
                </button>
              )}
            </div>
            {shippingProration && shippingProration.remainder > 0 && (
              <small className="erp-form-hint">
                Prorrateo: {shippingProration.shares.length - 1} u. de $
                {shippingProration.perUnit.toFixed(2)} + última unidad de $
                {shippingProration.lastUnit.toFixed(2)} (residuo $
                {shippingProration.remainder.toFixed(2)} en la última unidad).
              </small>
            )}
          </fieldset>
          <div className="erp-form-row">
            <Field label="Proveedor">
              {(a11y) => (
                <select {...a11y} className="erp-form-select" {...register("supplierId")}>
                  <option value="">Sin proveedor</option>
                  {suppliers
                    .filter((item) => item.is_active || item.id === product?.preferred_supplier_id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.display_name}
                        {item.is_active ? "" : " (inactivo)"}
                      </option>
                    ))}
                </select>
              )}
            </Field>
            <Field label="Código de proveedor">
              {(a11y) => (
                <input {...a11y} className="erp-form-input" {...register("supplierCode")} />
              )}
            </Field>
            <Field label="Código secundario">
              {(a11y) => (
                <input {...a11y} className="erp-form-input" {...register("secondaryCode")} />
              )}
            </Field>
          </div>
          <div className="erp-form-row">
            <Field label="Código de barras del producto">{(a11y) => <input {...a11y} className="erp-form-input"
              value={baseBarcode} onChange={(event) => { setBaseBarcode(event.target.value); setBaseBarcodeDirty(true); }} />}</Field>
            <button type="button" className="btn-secondary" onClick={() => void generateBarcode(-1)}>
              Generar EAN-13 interno para producto
            </button>
          </div>
          <fieldset className="form-fieldset" style={{ gridColumn: "1 / -1", minWidth: 0 }}>
            <legend>Colores</legend>
            <div className="erp-form-row">
              <div>
                <Field label="Color del catálogo">
                  {(a11y) => (
                    <select
                      {...a11y}
                      className="erp-form-select"
                      value={selectedColor}
                      onChange={(e) => setSelectedColor(e.target.value)}
                    >
                      <option value="">Elegí un color</option>
                      {colors.filter((color) => !variants.some((variant) => variant.color_id === color.id)).map((color) => (
                        <option key={color.id} value={color.id}>{color.name}</option>
                      ))}
                    </select>
                  )}
                </Field>
                <button type="button" className="pag-btn" disabled={!selectedColor || saving} onClick={addColor}>
                  Agregar color
                </button>
              </div>
              <div>
                <Field label="Crear color nuevo">
                  {(a11y) => (
                    <input
                      {...a11y}
                      className="erp-form-input"
                      value={newColor}
                      onChange={(e) => setNewColor(e.target.value)}
                    />
                  )}
                </Field>
                <button type="button" className="pag-btn" disabled={!newColor.trim() || saving} onClick={createColor}>
                  Crear color
                </button>
              </div>
            </div>
            {product && !stockEnabled && (
              <button type="button" className="pag-btn" style={{ marginTop: 12 }} onClick={() => setStockEnabled(true)}>
                Cargar stock inicial
              </button>
            )}
            {stockEnabled && variants.some((variant) => variant.is_active !== false) && (
              <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {sellableLocations.length
                  ? "Para cargar stock inicial, completá la cantidad, la ubicación y el costo."
                  : "No hay ubicaciones activas habilitadas para cargar stock inicial."}
              </p>
            )}
            {stockEnabled && variants.some((variant) => variant.is_active !== false) && (
              <Field label="Costo unitario para todas las variantes">
                {(a11y) => (
                  <input
                    {...a11y}
                    className="erp-form-input"
                    inputMode="decimal"
                    value={sharedStockCost}
                    onChange={(event) => {
                      const value = event.target.value;
                      setSharedStockCost(value);
                      variants.forEach((variant, index) => {
                        if (editedStockCosts.current.has(variant.code) || !initialStock?.[index]?.quantity?.trim()) return;
                        setValue(`initialStock.${index}.unitCost`, value, { shouldDirty: true });
                        setValue(`initialStock.${index}.confirmZeroCost`, false);
                      });
                    }}
                  />
                )}
              </Field>
            )}
            {variants.map((v, i) => {
              const showStock = stockEnabled && v.is_active !== false;
              const stockErrors = errors.initialStock?.[i];
              const priceError = submitCount > 0 && variantsDirty && hasInvalidOwnPrice(v)
                ? "Ingresá un precio propio válido con hasta dos decimales."
                : null;

              return (
                <section
                  key={v.id ?? v.code}
                  aria-label={v.name}
                  style={{ borderTop: "1px solid var(--border-line)", marginTop: 12, paddingTop: 12 }}
                >
                  <h4 style={{ margin: "0 0 12px" }}>{v.name}</h4>
                  {showStock && (
                    <div className="erp-form-row">
                      <Field label={`Cantidad inicial ${v.name}`} error={stockErrors?.quantity?.message}>
                        {(a11y) => (
                          <input
                            {...a11y}
                            className="erp-form-input"
                            type="number"
                            min="1"
                            step="1"
                            {...register(`initialStock.${i}.quantity`, {
                              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                                if (event.target.value && sharedStockCost && !editedStockCosts.current.has(v.code)) {
                                  setValue(`initialStock.${i}.unitCost`, sharedStockCost, { shouldDirty: true });
                                  setValue(`initialStock.${i}.confirmZeroCost`, false);
                                }
                              },
                            })}
                          />
                        )}
                      </Field>
                      <Field label={`Ubicación inicial ${v.name}`} error={stockErrors?.locationId?.message}>
                        {(a11y) => (
                          <Controller
                            name={`initialStock.${i}.locationId`}
                            control={form.control}
                            defaultValue=""
                            render={({ field }) => (
                              <select
                                {...a11y}
                                {...field}
                                className="erp-form-select"
                                value={field.value || defaultLocationId}
                              >
                                <option value="" disabled={Boolean(defaultLocationId)}>Elegí una ubicación…</option>
                                {sellableLocations.map((location) => (
                                  <option key={location.id} value={location.id}>{location.name}</option>
                                ))}
                              </select>
                            )}
                          />
                        )}
                      </Field>
                    </div>
                  )}
                  <div className="erp-form-row">
                    {showStock && (
                      <div>
                        <Field label={`Costo unitario inicial ${v.name}`} error={stockErrors?.unitCost?.message}>
                          {(a11y) => (
                            <Controller
                              name={`initialStock.${i}.unitCost`}
                              control={form.control}
                              render={({ field }) => (
                                <input
                                  {...a11y}
                                  {...field}
                                  value={field.value ?? (editedStockCosts.current.has(v.code) ? "" : sharedStockCost)}
                                  className="erp-form-input"
                                  inputMode="decimal"
                                  onChange={(event) => {
                                    editedStockCosts.current.add(v.code);
                                    field.onChange(event);
                                    setValue(`initialStock.${i}.confirmZeroCost`, false);
                                  }}
                                />
                              )}
                            />
                          )}
                        </Field>
                        {isZeroStockCost(initialStock?.[i]?.unitCost) && (
                          <Field label="Confirmo que el costo es cero" error={stockErrors?.confirmZeroCost?.message}>
                            {(a11y) => (
                              <input
                                {...a11y}
                                type="checkbox"
                                required
                                style={{ alignSelf: "flex-start" }}
                                {...register(`initialStock.${i}.confirmZeroCost`)}
                              />
                            )}
                          </Field>
                        )}
                      </div>
                    )}
                    <div>
                      <Field label={`Precio ${v.name}`}>
                        {(a11y) => (
                          <select
                            {...a11y}
                            className="erp-form-select"
                            value={v.final_price_mode ?? "inherit"}
                            onChange={(e) => changeVariant(i, {
                              final_price_mode: e.target.value === "own" ? "own" : "inherit",
                              final_price_ars: null,
                            })}
                          >
                            <option value="inherit">Heredado</option>
                            <option value="own">Propio</option>
                          </select>
                        )}
                      </Field>
                      {v.final_price_mode === "own" && (
                        <Field label={`Precio propio ${v.name}`} error={priceError}>
                          {(a11y) => (
                            <input
                              {...a11y}
                              className="erp-form-input"
                              type="number"
                              min="0"
                              step="0.01"
                              value={v.final_price_ars ?? ""}
                              onChange={(e) => changeVariant(i, {
                                final_price_ars: e.target.value === "" ? null : Number(e.target.value),
                              })}
                            />
                          )}
                        </Field>
                      )}
                    </div>
                  </div>
                  <div className="erp-form-row" style={{ alignItems: "center" }}>
                    <button type="button" className="btn-secondary" onClick={() => void generateBarcode(i)}>
                      Generar EAN-13 interno
                    </button>
                    <Field label="Código de barras">
                      {(a11y) => (
                        <input
                          {...a11y}
                          ref={(input) => { barcodeInputs.current[i] = input; }}
                          className="erp-form-input"
                          value={v.barcode ?? ""}
                          onChange={(e) => changeVariant(i, { barcode: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.preventDefault();
                          }}
                        />
                      )}
                    </Field>
                    <label className="erp-form-label">
                      <input
                        type="checkbox"
                        checked={v.is_active !== false}
                        onChange={(e) => {
                          if (!e.target.checked) unregister(`initialStock.${i}`);
                          changeVariant(i, { is_active: e.target.checked });
                        }}
                      />{" "}
                      Activo
                    </label>
                  </div>
                </section>
              );
            })}
            <small>
              El stock posterior se administra mediante movimientos de Stock.
            </small>
          </fieldset>
          <fieldset className="form-fieldset" style={{ gridColumn: "1 / -1", minWidth: 0 }}>
            <legend>Publicación web</legend>
            <Field label="Descripción interna (no se publica)" error={errors.internalDescription?.message}>
              {(a11y) => <textarea {...a11y} className="erp-form-textarea" {...register("internalDescription")} />}
            </Field>
            <Field label="Descripción web" error={errors.description?.message}>
              {(a11y) => <textarea {...a11y} className="erp-form-textarea" {...register("description")} />}
            </Field>
            <label className="erp-form-label" style={{ display: "block", marginBottom: 12 }}>
              <input
                type="checkbox"
                checked={customWeb}
                onChange={(e) => {
                  setCustomWeb(e.target.checked);
                  if (!e.target.checked)
                    setValue("publicName", "", { shouldDirty: true });
                }}
              />{" "}
              Personalizar nombre para la web
            </label>
            {customWeb && (
              <Field label="Nombre para la web" error={errors.publicName?.message}>
                {(a11y) => <input {...a11y} className="erp-form-input" {...register("publicName")} />}
              </Field>
            )}
            <Field
              label="Características"
              hint="Separá las características del producto con comas. No incluyas campañas."
              error={errors.tags?.message}
            >
              {(a11y) => <input {...a11y} className="erp-form-input" {...register("tags")} />}
            </Field>
            {template === "celular" && (
              <div className="erp-form-row">
                <Field label="Capacidad" error={errors.capacity?.message}>
                  {(a11y) => <input {...a11y} className="erp-form-input" {...register("capacity")} />}
                </Field>
                <Field label="Condición" error={errors.condition?.message}>
                  {(a11y) => (
                    <select {...a11y} className="erp-form-select" {...register("condition")}>
                      <option value="">Sin especificar</option>
                      <option value="nuevo">Nuevo</option>
                      <option value="usado">Usado</option>
                      <option value="reacondicionado">Reacondicionado</option>
                    </select>
                  )}
                </Field>
              </div>
            )}
            <Field
              label="Agregar fotos"
              hint={product?.media_initialized === false ? "Todavía no podés editar las fotos de este producto." : null}
            >
              {(a11y) => (
                <input
                  {...a11y}
                  className="erp-form-input"
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={product?.media_initialized === false}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    setMedia((old) => [
                      ...old,
                      ...files.map((file, i) => ({
                        file,
                        storage_path: "",
                        sort_order: old.length + i,
                        is_primary: old.length === 0 && i === 0,
                      })),
                    ]);
                    setMediaDirty(true);
                    e.target.value = "";
                  }}
                />
              )}
            </Field>
            {media.map((item, i) => (
              <div
                key={item.id ?? `${item.file?.name}-${i}`}
                style={{ borderTop: "1px solid var(--border-line)", marginTop: 12, paddingTop: 12 }}
              >
                <p style={{ margin: "0 0 8px", overflowWrap: "anywhere" }}>
                  {item.file?.name ?? item.storage_path.split("/").pop()}
                </p>
                <label className="erp-form-label" style={{ display: "block", marginBottom: 8 }}>
                  <input
                    type="radio"
                    name="primary-photo"
                    checked={Boolean(
                      item.is_primary && !item.variant_id && !item.variant_code,
                    )}
                    onChange={() => {
                      setMedia((old) =>
                        old.map((m, j) => ({
                          ...m,
                          is_primary:
                            j === i
                              ? true
                              : m.variant_id || m.variant_code
                                ? m.is_primary
                                : false,
                          variant_id: j === i ? null : m.variant_id,
                          variant_code: j === i ? undefined : m.variant_code,
                        })),
                      );
                      setMediaDirty(true);
                    }}
                  />{" "}
                  Principal
                </label>
                <Field label="Foto para">
                  {(a11y) => (
                    <select
                      {...a11y}
                      className="erp-form-select"
                      value={
                        item.variant_code ??
                        (item.variant_id
                          ? (variants.find((v) => v.id === item.variant_id)?.code ??
                            "")
                          : "")
                      }
                      onChange={(event) => {
                        const code = event.target.value;
                        setMedia((old) =>
                          old.map((m, j) =>
                            j === i
                              ? {
                                  ...m,
                                  variant_id: null,
                                  variant_code: code || undefined,
                                  is_primary: Boolean(code),
                                }
                              : code &&
                                  (m.variant_code === code ||
                                    m.variant_id ===
                                      variants.find((v) => v.code === code)?.id)
                                ? { ...m, is_primary: false }
                                : m,
                          ),
                        );
                        setMediaDirty(true);
                      }}
                    >
                      <option value="">Producto</option>
                      {variants.map((v) => (
                        <option key={v.code} value={v.code}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    className="pag-btn"
                    disabled={i === 0}
                    onClick={() => {
                      setMedia((old) => {
                        const next = [...old];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        return next;
                      });
                      setMediaDirty(true);
                    }}
                  >
                    Subir
                  </button>
                  <button
                    type="button"
                    className="pag-btn"
                    disabled={i === media.length - 1}
                    onClick={() => {
                      setMedia((old) => {
                        const next = [...old];
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        return next;
                      });
                      setMediaDirty(true);
                    }}
                  >
                    Bajar
                  </button>
                  <button
                    type="button"
                    className="pag-btn"
                    onClick={() => {
                      setMedia((old) => old.filter((_, j) => j !== i));
                      setMediaDirty(true);
                    }}
                  >
                    Quitar
                  </button>
                </div>
              </div>
            ))}
          </fieldset>
          {product && (
            <>
              <div className="erp-form-row" style={{ alignItems: "center" }}>
                <Field label="Nuevo código">
                  {(a11y) => (
                    <input
                      {...a11y}
                      className="erp-form-input"
                      value={newCode}
                      onChange={(e) => setNewCode(e.target.value)}
                    />
                  )}
                </Field>
                <button
                  type="button"
                  className="pag-btn"
                  style={{ justifySelf: "start" }}
                  disabled={saving || !newCode.trim()}
                  onClick={() => setConfirmRecode(true)}
                >
                  Recodificar
                </button>
              </div>
              <button
                type="button"
                className="pag-btn"
                style={{ justifySelf: "start" }}
                disabled={saving || loading || loadFailed}
                onClick={publish}
              >
                {product.web_status === "published"
                  ? "Pausar"
                  : product.web_status === "paused"
                    ? "Reanudar"
                    : "Publicar"}
              </button>
              <small>
                Publicar usa los datos guardados. Guardá los cambios antes de
                publicar.
              </small>
            </>
          )}
        </form>
      </Modal>
      <CatalogTypesManagement isOpen={manageTypes} onClose={() => setManageTypes(false)}
        categories={categories} brands={brands} models={models} onChanged={(id) => {
          onMastersChanged?.();
          void loadCatalogTypes().then((items) => {
            setCatalogTypes(items);
            const saved = items.find((item) => item.id === id);
            if (saved) {
              setValue("template", saved.sheet_template, { shouldDirty: true });
              setValue("typeId", saved.id, { shouldDirty: true });
              setValue("attributeValues", {}, { shouldDirty: true });
            }
          }).catch((error: unknown) => setError(dbMessage(error)));
        }} />
      <ConfirmDialog
        isOpen={Boolean(pendingValues)}
        title="Confirmar cambios sensibles"
        message={(() => {
          const hasStock = Boolean(
            product?.stock_balances?.some((balance) => Number(balance.quantity_on_hand) !== 0),
          );
          const warnings: string[] = [];
          if (hasStock) warnings.push("Este producto tiene stock.");
          if (hasSales) warnings.push("Este producto tiene ventas registradas.");
          return warnings.length
            ? `${changes.join("; ")}. ${warnings.join(" ")}`
            : changes.join("; ");
        })()}
        confirmLabel="Guardar cambios"
        variant="warning"
        onConfirm={() => {
          const values = pendingValues;
          setPendingValues(null);
          if (values) void save(values);
        }}
        onCancel={() => setPendingValues(null)}
      />
      <ConfirmDialog
        isOpen={confirmRecode}
        title="Recodificar producto"
        message={`¿Recodificar ${product?.internal_code ?? ""} a ${newCode.trim()}?`}
        confirmLabel="Recodificar"
        variant="warning"
        onConfirm={recode}
        onCancel={() => setConfirmRecode(false)}
        isPending={saving}
      />
    </>
  );
};
