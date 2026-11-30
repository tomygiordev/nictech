import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { listRepairPhotos } from "./api";
import { RepairPhotoGallery } from "./RepairPhotoGallery";

vi.mock("./api", () => ({ listRepairPhotos: vi.fn(), uploadRepairPhotos: vi.fn() }));

describe("galería de reparaciones", () => {
  it("abre una foto, navega con flechas y cierra con Escape", async () => {
    vi.mocked(listRepairPhotos).mockResolvedValue(
      ["frente", "dorso"].map((name) => ({
        id: name,
        object_path: name,
        mime_type: "image/jpeg",
        byte_size: 1,
        client_filename: `${name}.jpg`,
        recorded_at: "2026-01-01T00:00:00Z",
        signedUrl: `https://example.test/${name}`,
      })),
    );
    const user = userEvent.setup();
    render(<RepairPhotoGallery orderId="1" canEdit={false} />);
    await user.click(await screen.findByRole("button", { name: "Ampliar frente.jpg" }));
    const dialog = screen.getByRole("dialog", { name: "Foto del equipo" });
    expect(within(dialog).getByRole("img", { name: "frente.jpg" })).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(within(dialog).getByRole("img", { name: "dorso.jpg" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Foto del equipo" })).not.toBeInTheDocument();
  });
});
