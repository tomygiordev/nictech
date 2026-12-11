import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Content as DialogContent } from '@radix-ui/react-dialog';
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ShoppingCart, ChevronLeft, ChevronRight, X, MessageCircle, ShieldCheck, Truck } from 'lucide-react';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext, type CarouselApi } from '@/components/ui/carousel';
import { useCart } from '@/contexts/CartContext';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { buildProductGallery } from '@/lib/product-gallery';
import { productWhatsAppUrl } from '@/lib/product-url';
import { fetchStorefrontVariantDisplay, type StorefrontVariantDisplay } from '@/lib/storefront-display-api';
import { getVariantColor, isLightColor } from '@/lib/colors';
import { hasValidDiscount } from '@/lib/pricing';
import { resolveDisplayPrice, type StorefrontPromotionPrice } from '@/lib/promo-pricing';
import {
    formatDetailStockLabel,
    formatVariantSwatchTitle,
    type StockDisplayMode,
} from '@/lib/web-stock-display';
import { formatInstallmentsLabel, formatPromoEndLabel } from '@/lib/promo-display';
import { STOREFRONT_INSTALLMENTS } from '@/config/storefront-offers';

interface Product {
    id: string;
    name: string;
    price: number;
    legacy_price?: number;
    price_usd?: number | null;
    original_price?: number | null;
    legacy_original_price?: number | null;
    sale_expires_at?: string | null;
    legacy_sale_expires_at?: string | null;
    displayStock?: number | null;
    isAvailable?: boolean;
    isPurchasable?: boolean;
    stockDisplayMode?: StockDisplayMode;
    isFeatured?: boolean;
    image_url: string | null;
    additional_images: string[] | null;
    description: string | null;
    category?: { name: string };
    tags?: string[] | null;
    condition?: string | null;
    hasVariants?: boolean;
}

interface ProductDetailModalProps {
    product: Product | null;
    isOpen: boolean;
    onClose: () => void;
    promotionIndex?: ReadonlyMap<string, StorefrontPromotionPrice> | null;
    stockDisplayMode?: StockDisplayMode;
}

const galleryOptions = { breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } } };
const closeClassName = 'absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-10 grid h-11 w-11 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2';

export const ProductDetailModal = ({
    product,
    isOpen,
    onClose,
    promotionIndex,
    stockDisplayMode,
}: ProductDetailModalProps) => {
    const { addToCart } = useCart();

    const [variantRows, setVariantRows] = useState<StorefrontVariantDisplay[]>([]);
    const productId = product?.id;
    const variants = useMemo(() => variantRows.filter(v => v.product_id === productId), [variantRows, productId]);
    const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
    const selectedVariant = variants.find(v => v.variant_id === selectedVariantId);

    const images = useMemo(() => buildProductGallery({
        productImage: product?.image_url,
        additionalImages: product?.additional_images,
        variants,
        selectedVariantImage: selectedVariant?.image_url,
    }), [product, selectedVariant, variants]);

    useEffect(() => {
        setVariantRows([]);
        setSelectedVariantId(null);
        if (!isOpen || !productId) return;
        let cancelled = false;
        void fetchStorefrontVariantDisplay([productId]).then((rows) => {
            if (cancelled) return;
            setVariantRows(rows);
            setSelectedVariantId(rows.find(v => v.is_available)?.variant_id ?? null);
        }).catch(() => {
            // Without a verified variant, buying a variant product stays disabled.
        });
        return () => { cancelled = true; };
    }, [isOpen, productId]);

    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [currentImageIndex, setCurrentImageIndex] = useState(0);
    const [activeSlide, setActiveSlide] = useState(0);
    const [api, setApi] = useState<CarouselApi>();
    const openerRef = useRef<HTMLElement | null>(null);
    const galleryOpenerRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        setCurrentImageIndex(0);
        if (isOpen) {
            api?.scrollTo(0, true);
        } else {
            setLightboxOpen(false);
        }
    }, [api, isOpen, productId, selectedVariantId]);

    useEffect(() => {
        if (!api) return;
        const syncSlide = () => {
            const index = api.selectedScrollSnap();
            const slides = api.slideNodes();
            const focused = document.activeElement;
            if (focused && slides.some((slide) => slide.contains(focused))) {
                slides[index]?.querySelector('button')?.focus({ preventScroll: true });
            }
            setActiveSlide(index);
        };
        syncSlide();
        api.on('select', syncSlide).on('reInit', syncSlide);
        return () => { api.off('select', syncSlide).off('reInit', syncSlide); };
    }, [api]);

    const openLightbox = (index: number, button: HTMLButtonElement) => {
        galleryOpenerRef.current = button;
        setCurrentImageIndex(index);
        setLightboxOpen(true);
    };

    const closeLightbox = useCallback(() => {
        setLightboxOpen(false);
    }, []);

    const nextImage = useCallback((e?: React.MouseEvent) => {
        e?.stopPropagation();
        setCurrentImageIndex((prev) => (prev + 1) % images.length);
    }, [images.length]);

    const prevImage = useCallback((e?: React.MouseEvent) => {
        e?.stopPropagation();
        setCurrentImageIndex((prev) => (prev - 1 + images.length) % images.length);
    }, [images.length]);

    const baseLegacyPrice = product
        ? (promotionIndex !== undefined ? (product.legacy_price ?? product.price) : product.price)
        : 0;
    const baseLegacyOriginalPrice = product
        ? (promotionIndex !== undefined
            ? (product.legacy_original_price !== undefined ? product.legacy_original_price : product.original_price)
            : product.original_price)
        : null;
    const baseLegacySaleExpiresAt = product
        ? (promotionIndex !== undefined
            ? (product.legacy_sale_expires_at !== undefined ? product.legacy_sale_expires_at : product.sale_expires_at)
            : product.sale_expires_at)
        : null;
    const resolvedPrice = product
        ? resolveDisplayPrice(
            {
                productId: product.id,
                variantId: selectedVariant?.variant_id ?? null,
                legacyPrice: selectedVariant?.price ?? baseLegacyPrice,
                legacyOriginalPrice: baseLegacyOriginalPrice,
                legacySaleExpiresAt: baseLegacySaleExpiresAt,
            },
            promotionIndex,
        )
        : null;

    const handleAddToCart = () => {
        if (!product?.isPurchasable || !resolvedPrice) return;
        if ((product.hasVariants || variants.length > 0) && !selectedVariant) {
            toast.error('Por favor elige un color antes de agregar al carrito', { duration: 3000 });
            return;
        }
        if (selectedVariant ? !selectedVariant.is_available || !selectedVariant.is_purchasable : !product.isAvailable) return;

        const productName = variants.length > 0 && selectedVariant ? `${product.name} - ${selectedVariant.color}` : product.name;
        const mappedImageUrl = selectedVariant && selectedVariant.image_url ? selectedVariant.image_url : (product.image_url || null);

        const effectiveMode = selectedVariant?.stock_display_mode ?? stockDisplayMode ?? product.stockDisplayMode ?? 'availability';
        const displayStock = selectedVariant ? selectedVariant.display_stock : product.displayStock;

        addToCart({
            id: product.id,
            name: productName,
            price: resolvedPrice?.price ?? product.price,
            maxStock: effectiveMode === 'exact' ? displayStock ?? null : null,
            stockDisplayMode: effectiveMode,
            image_url: mappedImageUrl,
            variant: selectedVariant ? {
                id: selectedVariant.variant_id,
                color: selectedVariant.color,
                image_url: selectedVariant.image_url ?? undefined,
            } : undefined,
        });

        toast.success(`${productName} se agregó a tu carrito`, { duration: 3500 });

        onClose();
    };

    if (!product || !resolvedPrice) return null;

    const effectivePrice = resolvedPrice.price;
    const effectiveOriginalPrice = resolvedPrice.originalPrice;
    const showDiscount = hasValidDiscount({
        price: effectivePrice,
        originalPrice: effectiveOriginalPrice,
        saleExpiresAt: resolvedPrice.saleExpiresAt,
    });
    const promoEndLabel = showDiscount ? formatPromoEndLabel(resolvedPrice.saleExpiresAt) : null;
    const installmentsLabel = formatInstallmentsLabel(effectivePrice, STOREFRONT_INSTALLMENTS);
    const visibleTags = (product.tags ?? []).filter(
        (tag) => showDiscount || tag.trim().toUpperCase() !== 'CYBERMONDAY'
    );
    const isUsedProduct = Boolean(
        product.condition?.toLowerCase().includes('usado') ||
        product.condition?.toLowerCase().includes('reacondicionado') ||
        /\(usado\)/i.test(product.name) ||
        /reacondicionado|usado seleccionado/i.test(product.description ?? '')
    );
    const whatsappUrl = productWhatsAppUrl(product, effectivePrice, selectedVariant?.color);
    const reportedMode = selectedVariant?.stock_display_mode ?? stockDisplayMode ?? product.stockDisplayMode;
    const displayedStock = selectedVariant ? selectedVariant.display_stock : product.displayStock;
    const effectiveStockMode = reportedMode === 'exact' && displayedStock == null ? 'availability' : reportedMode ?? 'availability';
    const hasVariants = product.hasVariants || variants.length > 0;
    const isPurchasable = product.isPurchasable === true;
    const isAvailable = hasVariants ? selectedVariant?.is_available === true : product.isAvailable === true;
    const detailStockLabel = !isPurchasable ? null : formatDetailStockLabel({
        stock: product.displayStock ?? Number(product.isAvailable === true),
        hasVariants,
        selectedVariantStock: selectedVariant ? selectedVariant.display_stock ?? Number(selectedVariant.is_available) : null,
        totalVariantStock: variants.reduce((acc, v) => acc + (v.display_stock ?? 0), 0),
        anyVariantInStock: variants.some(v => v.is_available),
        mode: effectiveStockMode,
    });

    const purchaseActions = (
        <div className="min-w-0 space-y-2 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:col-start-2 md:px-8 md:py-5 lg:px-10">
            {detailStockLabel && (
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
                    <span className="text-muted-foreground">Disponibilidad:</span>
                    <span className={cn(
                        "font-medium",
                        detailStockLabel.tone === "available"
                            ? "text-green-700 dark:text-green-400"
                            : detailStockLabel.tone === "out"
                                ? "text-destructive"
                                : "text-muted-foreground"
                    )}>
                        {detailStockLabel.text}
                    </span>
                </div>
            )}

            {isPurchasable && (
                <Button
                    className="h-11 w-full rounded-xl text-base motion-reduce:transition-none dark:bg-blue-600 dark:text-white dark:hover:bg-blue-700 md:h-12"
                    size="lg"
                    disabled={!isAvailable || selectedVariant?.is_purchasable === false}
                    onClick={handleAddToCart}
                >
                    <ShoppingCart className="h-5 w-5 mr-2" />
                    {hasVariants && !selectedVariant ? 'Seleccioná un color' : isAvailable ? 'Añadir a carrito' : 'Sin stock'}
                </Button>
            )}

            <Button
                variant="outline"
                asChild
                className="h-auto min-h-11 w-full gap-2 whitespace-normal rounded-xl px-3 py-2 text-center text-sm font-medium leading-tight motion-reduce:transition-none"
            >
                <a href={whatsappUrl} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    {isPurchasable ? 'Consultar por este producto en WhatsApp' : 'Consultar por WhatsApp'}
                </a>
            </Button>
        </div>
    );

    return (
        <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogPortal>
                <DialogOverlay className="motion-reduce:!animate-none" />
                <DialogContent
                    className="fixed inset-0 z-50 m-auto grid h-[100dvh] min-w-0 grid-rows-[minmax(0,1fr)_auto] overflow-hidden bg-background outline-none md:h-[92dvh] md:w-[calc(100%_-_2rem)] md:max-w-7xl md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:rounded-2xl md:shadow-2xl"
                    onOpenAutoFocus={() => {
                        openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                    }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true });
                    }}
                >
                    <DialogTitle asChild>
                        <span className="sr-only">Detalles del producto: {product.name}</span>
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                        Vista detallada del producto {product.name}, incluyendo precio, descripción y opciones de compra.
                    </DialogDescription>

                    <DialogClose
                        className={cn(closeClassName, 'border border-border bg-background text-foreground ring-ring ring-offset-background hover:bg-muted')}
                        aria-label="Cerrar detalles del producto"
                    >
                        <X className="h-5 w-5" aria-hidden="true" />
                    </DialogClose>

                    <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain md:contents">
                        <div className="flex min-h-0 min-w-0 flex-col justify-center border-b border-border bg-white px-3 pb-3 pt-[max(3.75rem,env(safe-area-inset-top))] md:row-span-2 md:border-b-0 md:border-r md:p-6 lg:p-8">
                            {images.length > 0 ? (
                                <>
                                    <Carousel key={images.join('|')} setApi={setApi} opts={galleryOptions} aria-label="Galería del producto" className="h-[clamp(10rem,31dvh,23rem)] w-full md:min-h-0 md:flex-1">
                                        <CarouselContent className="h-full ml-0">
                                            {images.map((image, index) => (
                                                <CarouselItem key={`${image}-${index}`} className="flex h-full items-center justify-center p-0 basis-full">
                                                    <button
                                                        className="flex h-full w-full cursor-zoom-in items-center justify-center bg-white p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700 md:p-4"
                                                        onClick={(event) => openLightbox(index, event.currentTarget)}
                                                        tabIndex={activeSlide === index ? 0 : -1}
                                                        aria-label={`Ampliar imagen ${index + 1} de ${product.name}`}
                                                    >
                                                        <img
                                                            src={image}
                                                            alt={`${product.name} - Imagen ${index + 1}`}
                                                            className="h-full w-full object-contain"
                                                        />
                                                    </button>
                                                </CarouselItem>
                                            ))}
                                        </CarouselContent>
                                        {images.length > 1 && (
                                            <>
                                                <CarouselPrevious aria-label="Imagen anterior" className="left-1 h-11 w-11 bg-white text-neutral-900 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:ring-blue-700 focus-visible:ring-offset-white motion-reduce:transition-none" />
                                                <CarouselNext aria-label="Imagen siguiente" className="right-1 h-11 w-11 bg-white text-neutral-900 hover:bg-neutral-100 hover:text-neutral-900 focus-visible:ring-blue-700 focus-visible:ring-offset-white motion-reduce:transition-none" />
                                            </>
                                        )}
                                    </Carousel>
                                    {images.length > 1 && (
                                        <div className="mt-3 flex max-h-[25dvh] shrink-0 flex-wrap justify-center gap-2 overflow-y-auto p-1 md:mt-4">
                                            {images.map((image, index) => (
                                                <button
                                                    key={`${image}-thumbnail-${index}`}
                                                    type="button"
                                                    aria-label={`Ver imagen ${index + 1}`}
                                                    aria-current={activeSlide === index ? 'true' : undefined}
                                                    onClick={() => api?.scrollTo(index)}
                                                    className="h-12 w-12 rounded-md border-2 border-neutral-300 bg-white p-1 aria-[current=true]:border-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2 md:h-16 md:w-16"
                                                >
                                                    <img src={image} alt="" className="h-full w-full object-contain" />
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="flex h-36 flex-col items-center justify-center gap-2 text-neutral-600 md:h-auto">
                                    <div className="flex h-16 w-16 items-center justify-center rounded-full bg-neutral-100">
                                        <ShoppingCart className="h-8 w-8 opacity-50" />
                                    </div>
                                    <span className="text-sm">Sin imagen</span>
                                </div>
                            )}
                        </div>

                        <div className="min-h-0 min-w-0 break-words px-4 py-6 md:col-start-2 md:overflow-y-auto md:overscroll-contain md:px-8 md:pb-8 md:pt-16 lg:px-10">
                            <div className="mb-6">
                                <span className="mb-3 inline-block rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary dark:text-blue-300">
                                    {product.category?.name || 'Producto'}
                                </span>
                                <h2 className="text-2xl font-bold leading-tight text-foreground md:text-3xl lg:text-4xl">
                                    {product.name}
                                </h2>
                            </div>

                            <div className="mb-6">
                                {showDiscount && effectiveOriginalPrice != null && (
                                    <p className="text-base text-muted-foreground line-through">
                                        $ {effectiveOriginalPrice.toLocaleString('es-AR', { maximumFractionDigits: 0 })}
                                    </p>
                                )}
                                <span className="block text-3xl font-bold text-primary dark:text-blue-300 md:text-4xl">
                                    $ {effectivePrice.toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                                </span>
                                <p className="inline-flex items-center mt-2 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 text-xs font-medium">
                                    10% OFF abonando por transferencia bancaria
                                </p>
                                {promoEndLabel && <p className="mt-2 text-sm text-muted-foreground">{promoEndLabel}</p>}
                                {installmentsLabel && <p className="mt-2 text-sm text-muted-foreground">{installmentsLabel}</p>}
                            </div>

                            <div className="mb-6 text-base leading-relaxed text-muted-foreground">
                                <p className="whitespace-pre-line">{product.description || 'Sin descripción disponible.'}</p>
                            </div>

                            <div className="mb-6 space-y-3 rounded-xl border border-border/70 bg-muted/40 p-4 text-sm leading-relaxed text-muted-foreground">
                                <div className="flex items-start gap-2.5">
                                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                    <p>
                                        <strong className="text-foreground font-semibold">Garantía escrita: </strong>
                                        {isUsedProduct
                                            ? 'Usado seleccionado: revisado en laboratorio técnico con 90 días ' +
                                              '(3 meses) de garantía escrita Nictech.'
                                            : 'Garantía oficial escrita y respaldo técnico en nuestras sucursales.'}
                                    </p>
                                </div>
                                <div className="flex items-start gap-2.5">
                                    <Truck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                                    <p>
                                        <strong className="text-foreground font-semibold">Envíos y retiro: </strong>
                                        Retiro gratis en Urdinarrain (Héroes de Malvinas 08) · Envíos a todo el país (despacho en 24 a 48 hs hábiles).
                                    </p>
                                </div>
                            </div>

                            {visibleTags.length > 0 && (
                                <div className="flex flex-wrap gap-2 mb-6">
                                    {visibleTags.map((tag, index) => (
                                        <span key={index} className="px-2 py-1 rounded-md bg-secondary text-secondary-foreground text-xs font-medium">
                                            {tag}
                                        </span>
                                    ))}
                                </div>
                            )}

                            {variants.length > 0 && variants.some(v => v.is_available || !isPurchasable) && (
                                <div className="mb-0">
                                    <h3 className="text-sm font-medium mb-3 block text-muted-foreground">Color</h3>
                                    <div className="flex flex-wrap gap-3">
                                        {variants.filter(v => v.is_available || !isPurchasable).map(variant => (
                                            <button
                                                key={variant.variant_id}
                                                onClick={() => setSelectedVariantId(variant.variant_id)}
                                                className={cn(
                                                    "h-11 w-11 rounded-full border-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary shadow-sm flex items-center justify-center relative",
                                                    selectedVariant?.variant_id === variant.variant_id
                                                        ? "ring-2 ring-primary border-primary"
                                                        : "border-border hover:border-primary/50"
                                                )}
                                                aria-pressed={selectedVariant?.variant_id === variant.variant_id}
                                                title={formatVariantSwatchTitle(
                                                    variant.color, variant.display_stock ?? Number(variant.is_available),
                                                    isPurchasable ? variant.stock_display_mode : 'hidden',
                                                )}
                                            >
                                                <span
                                                    className="h-full w-full rounded-full border border-black/10"
                                                    style={{ backgroundColor: getVariantColor(variant.color) }}
                                                />
                                                {selectedVariant?.variant_id === variant.variant_id && (
                                                    <span className="absolute inset-0 flex items-center justify-center">
                                                        <div className={cn("h-2 w-2 rounded-full", isLightColor(variant.color) ? "bg-black" : "bg-white")} />
                                                    </span>
                                                )}
                                            </button>
                                        ))}
                                    </div>
                                    <p className="text-sm text-muted-foreground mt-2 font-medium">
                                        {selectedVariant ? selectedVariant.color : 'Selecciona un color'}
                                    </p>
                                </div>
                            )}
                        </div>
                    </div>

                    {purchaseActions}

                    <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
                        <DialogPortal>
                            <DialogOverlay className="z-[60] motion-reduce:!animate-none" />
                            <DialogContent
                                className="fixed inset-0 z-[61] flex flex-col bg-black text-white outline-none"
                                onClick={(event) => { if (event.target === event.currentTarget) closeLightbox(); }}
                                onKeyDown={(event) => {
                                    if (images.length < 2) return;
                                    if (event.key === 'ArrowRight') nextImage();
                                    if (event.key === 'ArrowLeft') prevImage();
                                }}
                                onCloseAutoFocus={(event) => {
                                    event.preventDefault();
                                    if (galleryOpenerRef.current?.isConnected) galleryOpenerRef.current.focus({ preventScroll: true });
                                }}
                            >
                                <DialogTitle className="sr-only">Galería ampliada de {product.name}</DialogTitle>
                                <DialogDescription className="sr-only">Fotos del producto a pantalla completa.</DialogDescription>
                                <DialogClose
                                    className={cn(closeClassName, 'bg-black/80 text-white ring-white ring-offset-black hover:bg-neutral-800')}
                                    aria-label="Cerrar"
                                >
                                    <X size={28} />
                                </DialogClose>

                                <div className="pointer-events-none flex min-h-0 flex-1 items-center justify-center px-4 pb-4 pt-16 sm:px-16">
                                    {images[currentImageIndex] && (
                                        <img
                                            src={images[currentImageIndex]}
                                            alt={`Imagen ampliada ${currentImageIndex + 1}`}
                                            className="pointer-events-auto max-h-full max-w-full select-none rounded-lg object-contain"
                                        />
                                    )}
                                </div>

                                {images.length > 1 && (
                                    <>
                                        <button
                                            onClick={prevImage}
                                            className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/80 p-2 text-white hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                                            aria-label="Anterior"
                                        >
                                            <ChevronLeft size={36} />
                                        </button>
                                        <button
                                            onClick={nextImage}
                                            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/80 p-2 text-white hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                                            aria-label="Siguiente"
                                        >
                                            <ChevronRight size={36} />
                                        </button>
                                    </>
                                )}

                                <div className="pointer-events-none pb-6 text-center text-sm text-white/80">
                                    {currentImageIndex + 1} / {images.length}
                                </div>
                            </DialogContent>
                        </DialogPortal>
                    </Dialog>
                </DialogContent>
            </DialogPortal>
        </Dialog>
    );
};
