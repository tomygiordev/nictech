export type DeliveryReceipt = {
  reference: string; customer: string; date: string; notes: string | null;
  lines: { description: string; delivered: number; pending: number }[];
};

export function DeliveryReceiptContent({ receipt }: { receipt: DeliveryReceipt }) {
  return <main><h1>Nictech · Recibo de entrega</h1><p>Venta: {receipt.reference}</p>
    <p>Cliente: {receipt.customer}</p><p>Fecha: {receipt.date}</p>
    <table><thead><tr><th>Producto</th><th>Entregado</th><th>Pendiente</th></tr></thead>
      <tbody>{receipt.lines.map((line, index) => <tr key={index}><td>{line.description}</td>
        <td>{line.delivered}</td><td>{line.pending}</td></tr>)}</tbody></table>
    {receipt.notes && <p>Observaciones: {receipt.notes}</p>}
    <p className="signature">Firma del cliente: __________________________</p>
    <p>Aclaración: _________________________________</p>
  </main>;
}

