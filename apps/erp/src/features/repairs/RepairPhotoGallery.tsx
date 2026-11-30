import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FormError } from "../../components/erp/FormFeedback";
import { Modal } from "../../components/erp/WorkspaceUi";
import { toUserMessage } from "../../lib/errors";
import { listRepairPhotos, uploadRepairPhotos, type RepairPhoto } from "./api";
import { RepairPhotosField } from "./RepairPhotosField";

type Props = { orderId: string; canEdit: boolean };

export function RepairPhotoGallery({ orderId, canEdit }: Props) {
  const [photos, setPhotos] = useState<RepairPhoto[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPhotos(await listRepairPhotos(orderId));
      setError(null);
    } catch (cause) {
      setError(toUserMessage(cause, "No se pudieron cargar las fotos."));
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (selected === null || photos.length === 0) return;
    const navigate = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft")
        setSelected((index) => (index === null ? null : (index - 1 + photos.length) % photos.length));
      if (event.key === "ArrowRight")
        setSelected((index) => (index === null ? null : (index + 1) % photos.length));
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [selected, photos.length]);

  const upload = async () => {
    setLoading(true);
    try {
      const result = await uploadRepairPhotos(orderId, files);
      setFiles([]);
      await load();
      if (result.errors.length)
        setError(result.errors.map((item) => `${item.file}: ${item.message}`).join("; "));
    } catch (cause) {
      setError(toUserMessage(cause, "No se pudieron subir las fotos."));
    } finally {
      setLoading(false);
    }
  };

  const current = selected === null ? null : photos[selected];
  return (
    <section className="flow-card repair-detail-card" aria-label="Fotos del equipo">
      <h3 className="repair-detail-card__title">Fotos del equipo</h3>
      {loading ? (
        <p className="repair-muted">Cargando fotos…</p>
      ) : photos.length === 0 ? (
        <p className="repair-muted">No hay fotos registradas.</p>
      ) : (
        <div className="repair-gallery">
          {photos.map((photo, index) => (
            <button
              key={photo.id}
              type="button"
              className="repair-gallery__thumb"
              onClick={() => setSelected(index)}
              aria-label={`Ampliar ${photo.client_filename}`}
            >
              <img src={photo.signedUrl} alt={photo.client_filename} />
            </button>
          ))}
        </div>
      )}
      <FormError message={error} />
      {canEdit && photos.length < 5 && (
        <>
          <RepairPhotosField files={files} onChange={setFiles} existingCount={photos.length} />
          <button
            type="button"
            className="btn-secondary"
            disabled={loading || !files.length}
            onClick={() => void upload()}
          >
            Agregar fotos
          </button>
        </>
      )}
      <Modal
        isOpen={Boolean(current)}
        onClose={() => setSelected(null)}
        title="Foto del equipo"
        maxWidth="820px"
      >
        {current && (
          <div className="repair-lightbox">
            <img src={current.signedUrl} alt={current.client_filename} />
            <div className="repair-lightbox__controls">
              <button
                type="button"
                className="btn-secondary"
                aria-label="Foto anterior"
                onClick={() => setSelected((selected! - 1 + photos.length) % photos.length)}
              >
                <ChevronLeft size={18} />
              </button>
              <span>
                {selected! + 1} de {photos.length}
              </span>
              <button
                type="button"
                className="btn-secondary"
                aria-label="Foto siguiente"
                onClick={() => setSelected((selected! + 1) % photos.length)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
