import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import ProfilePage from "../ProfilePage";
import { updateBackendProfile } from "../../services/profile";

const { user, getToken } = vi.hoisted(() => ({
  user: { id: "member", name: "Ada", email: "ada@example.test" },
  getToken: vi.fn().mockResolvedValue("test"),
}));
vi.mock("@clerk/clerk-react", () => ({ useAuth: () => ({ getToken }), useUser: () => ({ user: null }) }));
vi.mock("../../hooks/useAuth", () => ({ useAuth: () => ({ user, signOut: vi.fn() }) }));
vi.mock("../../hooks/useProfileStats", () => ({ useProfileStats: () => ({ savedRecords: [], applicationRecords: [] }) }));
vi.mock("../../hooks/usePersonalizedOpportunities", () => ({ clearRecommendationCache: vi.fn() }));
vi.mock("../../services/opportunityPreferences", () => ({ syncOpportunityPreferences: vi.fn().mockResolvedValue({}) }));
vi.mock("../../services/profile", () => ({
  fetchBackendProfile: vi.fn().mockResolvedValue({ user_id: "member", fullName: "Ada", school: "Edutu College", country: "Kenya" }),
  updateBackendProfile: vi.fn().mockImplementation(async (_token, fields) => ({ user_id: "member", ...fields })),
}));

describe("mobile profile editor", () => {
  it("preserves edits across sections and saves all fields without changing sign-in email", async () => {
    render(<MemoryRouter initialEntries={["/app/profile?edit=matches"]}><ProfilePage /></MemoryRouter>);
    await screen.findByDisplayValue("Ada");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada N." } });
    fireEvent.keyDown(screen.getByRole("tab", { name: "Personal" }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Education" })).toHaveFocus();
    fireEvent.change(screen.getByLabelText("School or university"), { target: { value: "City University" } });
    fireEvent.click(screen.getByRole("tab", { name: "Preferences" }));
    fireEvent.change(screen.getByLabelText("Skills"), { target: { value: "Writing, Design" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("button", { name: "Edit profile" });
    expect(updateBackendProfile).toHaveBeenCalledTimes(1);
    const [, payload] = vi.mocked(updateBackendProfile).mock.calls[0];
    expect(payload).toMatchObject({ fullName: "Ada N.", school: "City University", country: "Kenya", skills: ["Writing", "Design"] });
    expect(payload).not.toHaveProperty("email");
  });

  it("discards changes on cancel and reopens with the saved profile", async () => {
    render(<MemoryRouter initialEntries={["/app/profile"]}><ProfilePage /></MemoryRouter>);
    const edit = await screen.findByRole("button", { name: "Edit profile" });
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Discard me" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    expect(screen.getByLabelText("Full name")).toHaveValue("Ada");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });
});
