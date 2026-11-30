import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ProductDetailModal } from './ProductDetailModal';
import { indexPromotionPrices } from '@/lib/promo-pricing';
import { fetchStorefrontVariantDisplay } from '@/lib/storefront-display-api';

vi.mock('@/contexts/CartContext', () => ({ useCart: () => ({ addToCart: vi.fn() }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/storefront-display-api', () => ({
  fetchStorefrontVariantDisplay: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/components/ui/carousel', () => ({
  Carousel: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CarouselContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CarouselItem: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CarouselNext: () => null,
  CarouselPrevious: () => null,
}));

it('permite navegar y cerrar la galería aunque el modal bloquee el puntero en el body', async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  render(<ProductDetailModal isOpen onClose={close} product={{
    id: 'producto-qa', name: 'Producto QA', price: 10000, displayStock: 2, isAvailable: true, isPurchasable: true,
    image_url: '/foto1.webp', additional_images: ['/foto2.webp'], description: null,
  }} />);
  await user.click(screen.getByRole('button', { name: 'Ampliar imagen 1 de Producto QA' }));
  expect(document.body).toHaveStyle({ pointerEvents: 'none' });
  await user.click(screen.getByLabelText('Siguiente'));
  expect(screen.getByAltText('Imagen ampliada 2')).toHaveAttribute('src', '/foto2.webp');
  await user.click(screen.getByLabelText('Cerrar', { exact: true }));
  expect(screen.queryByAltText('Imagen ampliada 2')).not.toBeInTheDocument();
  expect(close).not.toHaveBeenCalled();
});

it('respeta los 3 modos de publicación de stock en el detalle del producto', () => {
  const product = {
    id: 'prod-stock',
    name: 'Auricular Nictech',
    price: 30000,
    displayStock: 7, isAvailable: true, isPurchasable: true,
    image_url: '/foto1.webp',
    additional_images: [],
    description: 'Sonido claro',
  };

  const { rerender } = render(
    <ProductDetailModal isOpen onClose={vi.fn()} product={product} stockDisplayMode="exact" />,
  );
  expect(screen.getAllByText('7 unidades').length).toBeGreaterThan(0);

  rerender(
    <ProductDetailModal isOpen onClose={vi.fn()} product={product} stockDisplayMode="availability" />,
  );
  expect(screen.getAllByText('Disponible').length).toBeGreaterThan(0);
  expect(screen.queryByText('7 unidades')).not.toBeInTheDocument();

  rerender(
    <ProductDetailModal isOpen onClose={vi.fn()} product={product} stockDisplayMode="hidden" />,
  );
  expect(screen.queryByText('Disponibilidad:')).not.toBeInTheDocument();
  expect(screen.queryByText('7 unidades')).not.toBeInTheDocument();
  expect(screen.queryByText('Disponible')).not.toBeInTheDocument();
});


it('muestra el precio web ARS en lugar del USD anterior', () => {
  const index = indexPromotionPrices([{
    product_id: 'prod-price', variant_id: null, list_price: 1200.5, effective_price: 1200.5,
    promotion_id: null, promotion_ends_at: null,
  }]);
  render(<ProductDetailModal isOpen onClose={vi.fn()} promotionIndex={index} product={{
    id: 'prod-price', name: 'Producto', price: 1000, price_usd: 5, displayStock: 1, isAvailable: true, isPurchasable: true,
    image_url: null, additional_images: [], description: null,
  }} />);
  expect(screen.getByText('$ 1.200,5')).toBeInTheDocument();
  expect(screen.queryByText(/USD 5/)).not.toBeInTheDocument();
});

it('no ofrece compra de un equipo publicado con seguimiento por serie', () => {
  render(<ProductDetailModal isOpen onClose={vi.fn()} product={{
    id: 'serial', name: 'Equipo con número de serie', price: 1000, isAvailable: true, isPurchasable: false,
    image_url: null, additional_images: [], description: null,
  }} />);
  expect(screen.getAllByRole('link', { name: 'Consultar por WhatsApp' }).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Añadir a carrito' })).not.toBeInTheDocument();
});

it.each([
  ['exact', 4, 'Rojo (4 disponibles)'],
  ['availability', null, 'Rojo (Disponible)'],
  ['hidden', null, 'Rojo'],
] as const)('usa la vista para una variante en modo %s', async (mode, amount, label) => {
  vi.mocked(fetchStorefrontVariantDisplay).mockResolvedValueOnce([{
    variant_id: 'rojo', product_id: 'equipo', color: 'Rojo', image_url: null, price: 1000,
    stock_display_mode: mode, display_stock: amount, is_available: true, is_purchasable: true,
  }]);
  render(<ProductDetailModal isOpen onClose={vi.fn()} product={{
    id: 'equipo', name: 'Equipo con variantes', price: 1000, isAvailable: true, isPurchasable: true,
    displayStock: amount, stockDisplayMode: mode, hasVariants: true,
    image_url: null, additional_images: [], description: null,
  }} />);
  expect(await screen.findByTitle(label)).toBeInTheDocument();
  expect(fetchStorefrontVariantDisplay).toHaveBeenLastCalledWith(['equipo']);
  if (mode !== 'exact') expect(screen.queryByText(/4 unidades|4 disponibles/)).not.toBeInTheDocument();
});
