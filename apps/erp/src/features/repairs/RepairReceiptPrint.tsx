export interface RepairPrintData {
  orderId: string;
  orderCode: string;
  trackingCode: string;
  openedAt: string;
  shopName: string;
  branchName: string;
  address?: string;
  phone?: string | null;
  customerName: string;
  customerPhone?: string | null;
  equipment: string;
  identifier?: string;
  fault: string;
  accessories: string[];
  condition: string;
  checklist: string;
  technician?: string | null;
  dueAt?: string | null;
  advance?: string;
}

export function RepairReceiptPrint({ data, qr }: { data: RepairPrintData; qr: string }) {
  const rows: Array<[string, string]> = [
    ["Ingreso", new Date(data.openedAt).toLocaleString("es-AR")],
    ["Cliente", [data.customerName, data.customerPhone].filter(Boolean).join(" · ")],
    ["Equipo", data.equipment],
    ["IMEI o serie", data.identifier || "No informado"],
    ["Falla declarada", data.fault],
    ["Accesorios", data.accessories.join(", ") || "Sin accesorios"],
    ["Estado estético", data.condition || "No informado"],
    ["Checklist", data.checklist],
    ["Técnico", data.technician || "Sin asignar"],
    ["Fecha prometida", data.dueAt ? new Date(data.dueAt).toLocaleString("es-AR") : "Sin fecha"],
  ];
  if (data.advance) rows.push(["Anticipo", data.advance]);
  return (
    <article className="receipt">
      <header className="receipt__header">
        <h1>{data.shopName || "Nictech"}</h1>
        <p>{data.branchName}</p>
        {data.address && <p>{data.address}</p>}
        {data.phone && <p>{data.phone}</p>}
      </header>
      <div className="receipt__order">
        <h2>Recibo de recepción</h2>
        <strong>{data.orderCode}</strong>
      </div>
      <table className="receipt__table">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="receipt__terms">
        El equipo se recibe para diagnóstico. Cualquier reparación y presupuesto quedan sujetos a la
        autorización del cliente.
      </p>
      <p className="receipt__signature">Firma del cliente: __________________________</p>
      <div className="receipt__qr">
        <strong>Seguí tu reparación</strong>
        <img src={qr} alt="QR de seguimiento" />
        <p>{data.trackingCode}</p>
      </div>
    </article>
  );
}
