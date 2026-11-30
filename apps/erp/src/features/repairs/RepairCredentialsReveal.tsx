import { useEffect, useRef, useState } from "react";
import { LockKeyhole } from "lucide-react";
import { FormError } from "../../components/erp/FormFeedback";
import { toUserMessage } from "../../lib/errors";
import { getRepairCredentials, type RepairCredential } from "./api";
import { PatternLock } from "./PatternLock";

export function RepairCredentialsReveal({ orderId, allowed }: { orderId: string; allowed: boolean }) {
  const [credential, setCredential] = useState<Exclude<RepairCredential, { kind: "none" }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [remaining, setRemaining] = useState(30);
  const request = useRef(0);

  useEffect(() => {
    setCredential(null);
    setError(null);
    return () => {
      request.current += 1;
    };
  }, [orderId, allowed]);
  useEffect(() => {
    if (!credential) return;
    setRemaining(30);
    const deadline = Date.now() + 30000;
    const interval = window.setInterval(() => {
      setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    }, 1000);
    const timer = window.setTimeout(() => setCredential(null), 30000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [credential]);

  if (!allowed) return null;
  const reveal = async () => {
    if (!window.confirm("Queda registrado que la consultaste. ¿Querés continuar?")) return;
    setLoading(true);
    setError(null);
    const requestId = ++request.current;
    try {
      const value = await getRepairCredentials(orderId);
      if (requestId === request.current) setCredential(value);
    } catch (cause) {
      if (requestId === request.current)
        setError(toUserMessage(cause, "No se pudo consultar la contraseña."));
    } finally {
      if (requestId === request.current) setLoading(false);
    }
  };
  return (
    <section
      className="flow-card repair-detail-card repair-credential-card"
      aria-label="Contraseña del equipo"
    >
      <div className="repair-credential-card__header">
        <LockKeyhole size={21} aria-hidden="true" />
        <div>
          <h3 className="repair-detail-card__title">Contraseña del equipo</h3>
          <p className="repair-muted">Queda registrado que la consultaste</p>
        </div>
      </div>
      <button type="button" className="btn-secondary" disabled={loading} onClick={() => void reveal()}>
        {loading ? "Consultando…" : "Ver contraseña"}
      </button>
      {credential && (
        <div className="repair-credential-card__secret">
          <p>Se oculta en {remaining} segundos.</p>
          {credential.kind === "pattern" ? (
            <PatternLock value={credential.sequence} readOnly />
          ) : (
            <p className="repair-credential-card__value">{credential.value}</p>
          )}
          <button type="button" className="btn-ghost" onClick={() => setCredential(null)}>
            Ocultar contraseña
          </button>
        </div>
      )}
      <FormError message={error} />
    </section>
  );
}
