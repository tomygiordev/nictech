import { useEffect, useState, type DragEvent } from "react";
import { Camera, X } from "lucide-react";

type Props = {
  files: File[];
  onChange: (files: File[]) => void;
  existingCount?: number;
  /** Sin fieldset ni título propio: el contenedor ya rotula la sección. */
  embedded?: boolean;
};

export function RepairPhotosField({ files, onChange, existingCount = 0, embedded = false }: Props) {
  const [error, setError] = useState("");
  const [urls, setUrls] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const next = files.map((file) => URL.createObjectURL(file));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  const addFiles = (selected: File[]) => {
    const invalid = selected.some(
      (file) =>
        !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10485760 || !file.size,
    );
    if (files.length + existingCount + selected.length > 5 || invalid) {
      setError("Elegí hasta 5 imágenes JPEG, PNG o WebP de hasta 10 MB cada una.");
      return;
    }
    setError("");
    onChange([...files, ...selected]);
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  };

  const Wrapper = embedded ? "div" : "fieldset";
  return (
    <Wrapper className={embedded ? "repair-photos" : "repair-section repair-photos"}>
      {!embedded && <legend className="repair-section__title">Fotos del equipo</legend>}
      <label
        className={`repair-photos__drop${dragging ? " is-dragging" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <Camera size={22} aria-hidden="true" />
        <span>Agregá hasta 5 fotos (golpes, rayones, pantalla)</span>
        <small>Arrastrá imágenes o elegí archivos · JPEG, PNG o WebP · hasta 10 MB</small>
        <input
          className="repair-photos__input"
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          aria-label="Agregar fotos"
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </label>
      <p className="repair-photos__count">{files.length + existingCount} de 5</p>
      {error && (
        <p className="repair-error" role="alert">
          {error}
        </p>
      )}
      <div className="repair-photos__grid">
        {files.map((file, index) => (
          <div className="repair-photos__thumb" key={`${file.name}-${index}`}>
            <img src={urls[index]} alt={file.name} />
            <button
              type="button"
              className="repair-photos__remove"
              aria-label={`Quitar ${file.name}`}
              onClick={() => onChange(files.filter((_, itemIndex) => index !== itemIndex))}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </Wrapper>
  );
}
