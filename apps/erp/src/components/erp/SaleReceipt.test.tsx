import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { describe, expect, it } from "vitest";
import SaleReceipt from "./SaleReceipt";
import type { DocumentSaleReceipt } from "../../types/DocumentSaleReceipt";

const receipt: DocumentSaleReceipt = {
  sale_id: "10000000-0000-4000-8000-000000000001",
  document_id: "10000000-0000-4000-8000-000000000002",
  document_number: "NF-00000007",
  branch_name: "Sucursal centro",
  invoice_kind: "non_fiscal",
  customer_display_name: "Cliente de prueba",
  customer_legal_name: "Cliente de prueba",
  currency_code: "ARS",
  exchange_rate: 1,
  subtotal_amount: 200,
  discount_amount: 0,
  tax_amount: 42,
  total_amount: 242,
  total_ars: 242,
  confirmed_at: "2026-09-22T12:00:00Z",
  document_status: "issued",
  sale_state: "confirmed",
  payment_state: "paid",
  payments: [{
    method_name: "Tarjeta",
    amount: 242,
    currency_code: "ARS",
    occurred_at: "2026-09-22T12:00:00Z",
    reversed: false,
  }],
  lines: [{
    description: "Teclado mecánico",
    quantity: 2,
    unit_price: 100,
    discount_amount: 0,
    tax_rate_percent: 21,
    tax_amount: 21,
    line_total: 121,
  }],
};

describe("SaleReceipt", () => {
  it("muestra cuotas sin recargo en el comprobante", () => {
    render(<SaleReceipt receipt={{
      ...receipt,
      payments: [{ method_name: "Tarjeta", amount: 300, currency_code: "ARS", occurred_at: "2026-11-28",
        reversed: false, installment_count: 3, surcharge_amount: 0, surcharge_percent: 0 }],
    }} />);
    expect(screen.getByText(/Tarjeta.*3 cuotas/)).toBeInTheDocument();
  });

  it("renders a printable local receipt with real line items and totals", () => {
    render(<SaleReceipt receipt={receipt} />);

    expect(screen.getByLabelText("Comprobante local de venta")).toHaveAttribute("id", "printable-labels-area");
    expect(screen.getByText("Comprobante no fiscal")).toBeInTheDocument();
    expect(screen.getByText("Teclado mecánico")).toBeInTheDocument();
    expect(screen.getAllByText("Cliente de prueba")).toHaveLength(1);
    expect(screen.queryByText("Razón social:")).not.toBeInTheDocument();
    const receiptArea = screen.getByLabelText("Comprobante local de venta");
    expect(receiptArea).toHaveTextContent("Sucursal centro");
    expect(screen.getByText(/Total:/)).toHaveTextContent("242");
    expect(receiptArea).toHaveTextContent("Estado comercial: Confirmada");
    expect(receiptArea).toHaveTextContent("Estado de pago: Pagado");
    expect(screen.getByText("Pagos y reversos registrados en ERP")).toBeInTheDocument();
    expect(screen.getByText(/Tarjeta/)).toHaveTextContent("Pago original");
    expect(receiptArea).toHaveTextContent("Comprobante de uso interno; no sustituye una factura fiscal.");
  });

  it("shows the legal name only when it differs from the customer's visible name", () => {
    render(<SaleReceipt receipt={{ ...receipt, customer_legal_name: "Prueba S.A." }} />);

    expect(screen.getByText("Cliente de prueba")).toBeInTheDocument();
    expect(screen.getByText("Prueba S.A.")).toBeInTheDocument();
    expect(screen.getByText("Razón social:")).toBeInTheDocument();
  });

  it("translates cancelled and refunded states and clarifies that the reversal is recorded in ERP", () => {
    render(
      <SaleReceipt
        receipt={{
          ...receipt,
          sale_state: "cancelled",
          payment_state: "refunded",
          payments: [{ ...receipt.payments[0], reversed: true }],
        }}
      />,
    );

    const receiptArea = screen.getByLabelText("Comprobante local de venta");
    expect(receiptArea).toHaveTextContent("Estado comercial: Cancelada");
    expect(receiptArea).toHaveTextContent("Estado de pago: Revertido en ERP");
    expect(screen.getByText(/Reverso registrado en ERP/)).toBeInTheDocument();
    expect(screen.queryByText(/Reembolso externo realizado/i)).not.toBeInTheDocument();
  });

  it.each([
    ["unpaid", "Sin pagar"],
    ["partial", "Pago parcial"],
    ["paid", "Pagado"],
    ["refunded", "Revertido en ERP"],
  ])("translates payment status %s", (paymentState, label) => {
    render(<SaleReceipt receipt={{ ...receipt, payment_state: paymentState }} />);

    expect(screen.getByLabelText("Comprobante local de venta")).toHaveTextContent(`Estado de pago: ${label}`);
  });

  it("renders v2 receipt preserving up to 4 decimal places without hiding fractional cents", () => {
    const v2Receipt: DocumentSaleReceipt = {
      ...receipt,
      pricing_version: "v2",
      total_amount: 300.015,
      total_ars: 300.015,
      subtotal_amount: 247.9463,
      tax_amount: 52.0687,
      lines: [
        {
          description: "Pieza de precisión",
          quantity: 3,
          unit_price: 82.6488,
          discount_amount: 0,
          tax_rate_percent: 21,
          tax_amount: 52.0687,
          line_total: 300.015,
          pricing_version: "v2",
          unit_gross_price: 100.005,
          net_subtotal_amount: 247.9463,
          gross_discount_amount: 0,
        },
      ],
      payments: [
        {
          method_name: "Efectivo",
          amount: 300.015,
          currency_code: "ARS",
          occurred_at: "2026-10-21T01:00:00Z",
          reversed: false,
        },
      ],
    };

    render(<SaleReceipt receipt={v2Receipt} />);

    const receiptArea = screen.getByLabelText("Comprobante local de venta");
    const normalized = receiptArea.textContent?.replace(/\u00a0/g, " ") || "";

    // Header labels for v2
    expect(screen.getByText("Precio unit. (IVA inc.)")).toBeInTheDocument();
    expect(screen.getByText(/Subtotal neto:/)).toBeInTheDocument();
    expect(screen.getByText(/IVA discriminado:/)).toBeInTheDocument();

    // 4-decimal exact amounts formatted with formatPosCurrency
    expect(normalized).toContain("ARS 100,005");
    expect(normalized).toContain("ARS 300,015");
    expect(normalized).toContain("ARS 247,9463");
    expect(normalized).toContain("ARS 52,0687");
  });

  it("renders legacy v1 receipt with standard fixed 2-decimal formatting and legacy headers", () => {
    const v1Receipt: DocumentSaleReceipt = {
      ...receipt,
      pricing_version: "v1",
      total_amount: 100.005,
      total_ars: 100.005,
      subtotal_amount: 82.6488,
      tax_amount: 17.3562,
      lines: [
        {
          description: "Legacy Item",
          quantity: 1,
          unit_price: 82.65,
          discount_amount: 0,
          tax_rate_percent: 21,
          tax_amount: 17.36,
          line_total: 100.005,
          pricing_version: "v1",
        },
      ],
    };

    render(<SaleReceipt receipt={v1Receipt} />);

    const receiptArea = screen.getByLabelText("Comprobante local de venta");
    const normalized = receiptArea.textContent?.replace(/\u00a0/g, " ") || "";

    // Legacy headers
    expect(screen.getByText("Precio unitario")).toBeInTheDocument();
    expect(screen.queryByText("Precio unit. (IVA inc.)")).not.toBeInTheDocument();
    expect(screen.getByText(/Subtotal:/)).toBeInTheDocument();
    expect(screen.getByText(/Impuestos:/)).toBeInTheDocument();

    // Legacy formats with fixed 2 decimals (100.005 rounds to 100,01 in legacy formatCurrency)
    expect(normalized).toContain("ARS 100,01");
  });
});
