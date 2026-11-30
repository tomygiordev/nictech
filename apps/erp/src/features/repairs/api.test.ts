import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getIntakeTemplateForEquipment,
  listRepairOrders,
  parseRepairCredentials,
  saveRepairCredentials,
  uploadRepairPhotos,
} from "./api";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  publicRpc: vi.fn(),
  upload: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
  gte: vi.fn(),
  lt: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    schema: () => ({ rpc: mocks.publicRpc }),
    storage: { from: () => ({ upload: mocks.upload }) },
    from: () => {
      const chain = {
        select: () => chain, eq: () => chain, order: mocks.order, gte: mocks.gte, lt: mocks.lt, range: mocks.range,
      };
      mocks.gte.mockReturnValue(chain);
      mocks.lt.mockReturnValue(chain);
      if (!mocks.order.getMockImplementation()) mocks.order.mockReturnValue(chain);
      return chain;
    },
  },
}));

const template = (code: string, version: number) => ({
  id: `${code}-${version}`,
  template_id: code,
  version,
  definition: [{ key: "enciende", label: "Enciende", required: true }],
  repair_test_templates: { id: code, code, name: code, kind: "intake", is_active: true },
});

describe("API de ingreso de taller", () => {
  beforeEach(() => vi.resetAllMocks());
  it("valida la forma de credenciales y rechaza datos inválidos", () => {
    expect(parseRepairCredentials({ kind: "pin", value: "1234" })).toEqual({ kind: "pin", value: "1234" });
    expect(parseRepairCredentials({ kind: "pattern", sequence: [1, 5, 9, 6] }).kind).toBe("pattern");
    expect(() => parseRepairCredentials({ kind: "pattern", sequence: [1, "2"] })).toThrow();
    expect(() => parseRepairCredentials({ kind: "pattern", sequence: [1, 2, 3] })).toThrow();
    expect(() => parseRepairCredentials({ kind: "pattern", sequence: [1, 2, 2, 3] })).toThrow();
    expect(() => parseRepairCredentials({ kind: "pattern", sequence: [0, 1, 2, 3] })).toThrow();
    expect(() => parseRepairCredentials({ kind: "pin", value: "12a4" })).toThrow();
    expect(() => parseRepairCredentials({ kind: "password", value: 42 })).toThrow();
  });
  it("no guarda credenciales de tipo none", async () => {
    expect(await saveRepairCredentials("order", { kind: "none" })).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("elige la versión más reciente del tipo o standard_intake como respaldo", async () => {
    mocks.order.mockResolvedValue({
      data: [template("standard_intake", 3), template("intake_pc", 2), template("intake_pc", 1)],
      error: null,
    });
    expect((await getIntakeTemplateForEquipment("PC"))?.id).toBe("intake_pc-2");
    expect((await getIntakeTemplateForEquipment("Notebook"))?.id).toBe("standard_intake-3");
    expect((await getIntakeTemplateForEquipment("Otro"))?.id).toBe("standard_intake-3");
  });
  it("registra el hash, el slot y sube al path registrado sin upsert", async () => {
    mocks.rpc.mockImplementation((name: string) =>
      name === "create_repair_media_upload_token"
        ? Promise.resolve({ data: [{ upload_token: "token", upload_token_id: "token-id" }], error: null })
        : Promise.resolve({ data: [{ id: "media-id", object_path: "repair-private/path" }], error: null }),
    );
    mocks.publicRpc.mockResolvedValue({ data: "media-id", error: null });
    mocks.upload.mockResolvedValue({ error: null });
    const file = new File(["abc"], "foto.png", { type: "image/png" });
    if (!file.arrayBuffer)
      Object.defineProperty(file, "arrayBuffer", {
        value: () => Promise.resolve(new TextEncoder().encode("abc").buffer),
      });
    expect(await uploadRepairPhotos("order", [file])).toEqual({ uploaded: 1, errors: [] });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "create_repair_media_upload_token",
      expect.objectContaining({
        max_file_count: 5,
        max_total_bytes: 52428800,
        allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
      }),
    );
    expect(mocks.publicRpc).toHaveBeenCalledWith(
      "register_repair_private_media",
      expect.objectContaining({
        file_slot: 1,
        sha256_digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      }),
    );
    expect(mocks.upload).toHaveBeenCalledWith("repair-private/path", file, {
      upsert: false,
      contentType: "image/png",
    });
  });
});

it("consulta el rango histórico en el servidor y recorre páginas hasta agotarlo", async () => {
  vi.resetAllMocks();
  mocks.range.mockResolvedValueOnce({
    data: Array.from({ length: 200 }, (_, i) => ({ id: `repair-${i}`, intake_accessories: [], latest_quote: null })),
    error: null,
  }).mockResolvedValueOnce({ data: [{ id: "repair-old", intake_accessories: [], latest_quote: null }], error: null });

  const repairs = await listRepairOrders({ from: "2025-10-01", to: "2025-10-31" });

  expect(mocks.gte).toHaveBeenCalledWith("opened_at", new Date(2025, 9, 1).toISOString());
  expect(mocks.lt).toHaveBeenCalledWith("opened_at", new Date(2025, 10, 1).toISOString());
  expect(mocks.order).toHaveBeenCalledWith("id", { ascending: false });
  expect(mocks.range.mock.calls).toEqual([[0, 199], [200, 399]]);
  expect(repairs.at(-1)?.id).toBe("repair-old");
});
