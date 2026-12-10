import React from 'react';
import { ShoppingCart, Package, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCart } from '@/contexts/CartContext';
import { toast } from 'sonner';
import { productWhatsAppUrl } from '@/lib/product-url';
import { calculateDiscountPercentage, hasValidDiscount } from '@/lib/pricing';
import { resolveDisplayPrice, type StorefrontPromotionPrice } from '@/lib/promo-pricing';
import { formatCardStockLabel, type StockDisplayMode } from '@/lib/web-stock-display';
import { formatInstallmentsLabel, formatPromoEndLabel } from '@/lib/promo-display';
import { STOREFRONT_INSTALLMENTS } from '@/config/storefront-offers';

interface ProductCardProps {
  id: string;
  name: string;
  price: number;
  price_usd?: number | null;
  original_price?: number | null;
  sale_expires_at?: string | null;
  promotionIndex?: ReadonlyMap<string, StorefrontPromotionPrice> | null;
  displayStock: number | null;
  isAvailable: boolean;
  isPurchasable: boolean;
  stockDisplayMode?: StockDisplayMode;
  isFeatured?: boolean;
  image_url?: string;
  description?: string;
  category: string;
  tags?: string[] | null;
  condition?: string | null;
  hasVariants?: boolean;
  variantPrices?: number[];
  festive?: boolean;
  onSelectVariant?: () => void;
}

const getTagStyle = (index: number) => {
  if (index % 2 === 0) {
    // Brand Blue
    return 'bg-secondary/10 text-secondary border-secondary/20';
  } else {
    // Brand Red
    return 'bg-red-500/10 text-red-800 dark:text-red-300 border-red-500/20';
  }
};

export const ProductCard = React.memo(({
  id,
  name,
  price,
  original_price,
  sale_expires_at,
  promotionIndex,
  displayStock,
  isAvailable,
  isPurchasable,
  stockDisplayMode = 'availability',
  isFeatured = false,
  image_url,
  description,
  category,
  tags,
  condition,
  hasVariants = false,
  variantPrices = [],
  festive = false,
  onSelectVariant,
}: ProductCardProps) => {
  const { addToCart } = useCart();
  const stock = displayStock ?? Number(isAvailable);
  const mode = stockDisplayMode === 'exact' && displayStock === null ? 'availability' : stockDisplayMode;
  const resolvedPrice = resolveDisplayPrice(
    {
      productId: id,
      legacyPrice: price,
      legacyOriginalPrice: original_price,
      legacySaleExpiresAt: sale_expires_at,
    },
    promotionIndex,
  );
  const displayPrice = variantPrices.length ? Math.min(...variantPrices) : resolvedPrice.price;
  const hasPriceRange = new Set(variantPrices).size > 1;
  const showDiscount = hasValidDiscount({
    price: displayPrice,
    originalPrice: resolvedPrice.originalPrice,
    saleExpiresAt: resolvedPrice.saleExpiresAt,
  });
  const promoEndLabel = showDiscount ? formatPromoEndLabel(resolvedPrice.saleExpiresAt) : null;
  const installmentsLabel = formatInstallmentsLabel(displayPrice, STOREFRONT_INSTALLMENTS, { fromPrefix: hasPriceRange });
  const discountPercentage = showDiscount
    ? calculateDiscountPercentage({ price: displayPrice, originalPrice: resolvedPrice.originalPrice })
    : null;
  const visibleTags = (tags ?? []).filter(
    (tag) => showDiscount || tag.trim().toUpperCase() !== 'CYBERMONDAY'
  );
  const isUsedProduct = Boolean(
    condition?.toLowerCase().includes('usado') ||
    condition?.toLowerCase().includes('reacondicionado') ||
    /\(usado\)/i.test(name)
  );

  const handleAddToCart = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isPurchasable || !isAvailable) return;
    if (hasVariants) {
      onSelectVariant?.();
      return;
    }
    addToCart({
      id,
      name,
      price: resolvedPrice.price,
      maxStock: mode === 'exact' ? displayStock : null,
      stockDisplayMode: mode,
      image_url: image_url || null,
    });
    toast.success(`${name} se agregó a tu carrito`, { duration: 3500 });
  };

  return (
    <div className="group bg-card rounded-2xl border border-border overflow-hidden card-hover h-full flex flex-col transition-all duration-300 ease-out-default">
      {/* Image */}
      <div className="relative aspect-square bg-white overflow-hidden p-1.5 sm:p-2">
        {image_url ? (
          <img
            src={image_url}
            alt={name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 ease-out-default group-hover:scale-105"
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center">
            <Package className="h-10 w-10 sm:h-16 sm:w-16 text-muted-foreground/30" />
          </div>
        )}

        {/* Category badge */}
        <div className="absolute top-2 left-2 sm:top-3 sm:left-3 flex flex-col gap-1 z-10">
          <span className="px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-background/90 backdrop-blur-sm text-[10px] sm:text-xs font-medium text-foreground shadow-sm">
            {category}
          </span>
          {isFeatured && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[9px] sm:text-[10px] font-bold w-fit shadow-sm">
              Destacado
            </span>
          )}
          {showDiscount && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[9px] sm:text-[10px] font-bold w-fit shadow-sm">
              <span>PROMO</span>
              {discountPercentage ? <span>-{discountPercentage}%</span> : null}
            </span>
          )}
        </div>

        {/* Out of stock overlay */}
        {isPurchasable && !isAvailable && mode !== 'hidden' && (
          <div className="absolute inset-0 bg-foreground/45 flex items-center justify-center z-10">
            <span className="px-2.5 py-1 sm:px-4 sm:py-2 rounded-full bg-background text-foreground text-xs sm:font-medium shadow-sm">
              Agotado
            </span>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="p-3 sm:p-5 flex flex-col flex-1">
        <h3 className="font-semibold text-foreground text-sm sm:text-lg mb-1 line-clamp-2 group-hover:text-primary transition-colors duration-200">
          {name}
        </h3>
        {isUsedProduct && (
          <span className="inline-flex items-center w-fit px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border border-emerald-500/25 text-[10px] sm:text-xs font-medium mb-1.5">
            Usado seleccionado · Garantía 90 días
          </span>
        )}
        <div className="mb-3 hidden h-10 sm:block">
          {description ? (
            <p className="h-full overflow-hidden text-sm leading-5 text-muted-foreground line-clamp-2">
              {description}
            </p>
          ) : null}
        </div>

        {/* Tags */}
        {visibleTags.length > 0 && (
          <div className="flex-wrap gap-1.5 mb-3.5 hidden sm:flex">
            {visibleTags.slice(0, 3).map((tag, index) => {
              const tagStyle = getTagStyle(index);
              return (
                <span key={index} className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] uppercase font-bold tracking-wider border ${tagStyle}`}>
                  <span className="h-1 w-1 rounded-full bg-current mr-1 shrink-0" />
                  {tag}
                </span>
              );
            })}
            {visibleTags.length > 3 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground border border-border/40">+{visibleTags.length - 3}</span>
            )}
          </div>
        )}

        <div className={`relative mt-auto flex pt-2.5 sm:pt-4 border-t border-border/50 ${
          isPurchasable ? 'items-center justify-between' : 'flex-col items-start gap-2'
        }`}>
          {festive && (
            <span
              aria-hidden="true"
              data-fiesta-catalog="card"
              className="pointer-events-none absolute -top-px left-0 h-px w-8 bg-[linear-gradient(to_right,#557F6A_0_40%,#C39A49_40%_65%,#97313A_65%)]"
            />
          )}
          <div className="min-w-0 flex-1">
              <>
                {showDiscount && resolvedPrice.originalPrice != null && (
                  <span className="text-[11px] sm:text-sm text-muted-foreground line-through block whitespace-nowrap">
                    $ {resolvedPrice.originalPrice.toLocaleString('es-AR', { maximumFractionDigits: 0 })}
                  </span>
                )}
                <span className="text-sm sm:text-lg xl:text-xl font-bold text-primary block whitespace-nowrap tracking-tight">
                  {hasPriceRange ? 'Desde ' : ''}$ {displayPrice.toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                </span>
                <p className="text-[10px] sm:text-xs font-medium text-emerald-700 dark:text-emerald-400 mt-0.5">
                  10% OFF por transferencia
                </p>
              </>
            {promoEndLabel && <p className="text-[10px] sm:text-xs text-muted-foreground">{promoEndLabel}</p>}
            {installmentsLabel && <p className="text-[10px] sm:text-xs text-muted-foreground">{installmentsLabel}</p>}
            {(() => {
              const stockLabel = isPurchasable ? formatCardStockLabel(stock, mode) : null;
              return stockLabel ? (
                <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5">
                  {stockLabel}
                </p>
              ) : null;
            })()}
          </div>

          {isPurchasable ? (
            <Button
              variant="default"
              size="icon"
              className="rounded-full h-9 w-9 sm:h-11 sm:w-11 shrink-0 ml-1.5 sm:ml-2 hover:bg-primary/90 shadow-sm transition-all duration-100 ease-out-default active:scale-[0.93] select-none"
              disabled={!isAvailable}
              onClick={handleAddToCart}
              title="Añadir a carrito"
            >
              <ShoppingCart className="h-4 w-4 sm:h-5 sm:w-5" />
            </Button>
          ) : (
            <Button variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal px-2 text-xs" asChild>
              <a
                href={productWhatsAppUrl({ id, name }, displayPrice)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <MessageCircle className="mr-1 h-4 w-4 shrink-0" aria-hidden="true" />
                Consultar por WhatsApp
              </a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
});
