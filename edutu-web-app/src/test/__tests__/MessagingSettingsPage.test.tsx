import "../../i18n";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import MessagingSettingsPage from "../../components/MessagingSettingsPage";
import { productApiRequest } from "../../services/productApi";

const { getToken } = vi.hoisted(() => ({ getToken: async () => "clerk-token" }));
vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({ getToken }),
  useUser: () => ({ user: { fullName: "Test Learner" } }),
}));
vi.mock("../../services/productApi", () => ({ productApiRequest: vi.fn() }));

describe("WhatsApp account settings", () => {
  it("claims only on click and shows the message the original chat must send", async () => {
    vi.mocked(productApiRequest).mockImplementation(async path => path === "/whatsapp/claim"
      ? { command: "LINK proof-code" } : { available: true, connected: false, chatNumber: "12345678901" });
    const token = "a".repeat(64);
    render(<MemoryRouter initialEntries={["/whatsapp#link=" + token]}>
      <MessagingSettingsPage channel="whatsapp" />
    </MemoryRouter>);
    expect(await screen.findByText(/Link Test Learner/)).toBeInTheDocument();
    expect(productApiRequest).not.toHaveBeenCalledWith("/whatsapp/claim", expect.anything(), expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Get linking code" }));
    expect(await screen.findByText("LINK proof-code")).toBeInTheDocument();
    expect(productApiRequest).toHaveBeenCalledWith("/whatsapp/claim", "clerk-token", {
      method: "POST", body: JSON.stringify({ token }), maxAttempts: 1,
    });
  });

  it("lets the signed-in learner disconnect without access to the phone", async () => {
    let connected = true;
    vi.mocked(productApiRequest).mockImplementation(async (_path, _token, options) => {
      if (options?.method === "DELETE") connected = false;
      return { available: true, connected, chatNumber: "12345678901" };
    });
    render(<MemoryRouter initialEntries={["/whatsapp"]}><MessagingSettingsPage channel="whatsapp" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect WhatsApp" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("WhatsApp disconnected"));
    expect(productApiRequest).toHaveBeenCalledWith("/whatsapp/link", "clerk-token", { method: "DELETE" });
  });
  it("opens the configured business chat with LINK for disconnected learners", async () => {
    vi.mocked(productApiRequest).mockResolvedValue({ available: true, connected: false, chatNumber: "12345678901" });
    render(<MemoryRouter><MessagingSettingsPage channel="whatsapp" /></MemoryRouter>);
    expect(await screen.findByRole("link", { name: "Connect WhatsApp" })).toHaveAttribute("href", "https://wa.me/12345678901?text=LINK");
    expect(screen.queryByRole("button", { name: "Disconnect WhatsApp" })).toBeNull();
  });

  it("explains an unconfigured channel without offering connection actions", async () => {
    vi.mocked(productApiRequest).mockResolvedValue({ available: false, connected: false, chatNumber: null });
    render(<MemoryRouter><MessagingSettingsPage channel="whatsapp" /></MemoryRouter>);
    expect(await screen.findByText("WhatsApp linking is currently unavailable.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([false, true])("revokes a previous connection when the current number is available=%s", async available => {
    let canDisconnect = true;
    vi.mocked(productApiRequest).mockImplementation(async (_path, _token, options) => {
      if (options?.method === "DELETE") canDisconnect = false;
      return { available, connected: false, canDisconnect };
    });
    render(<MemoryRouter><MessagingSettingsPage channel="whatsapp" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect WhatsApp" }));
    expect(await screen.findByText("WhatsApp disconnected from your Edutu account.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Disconnect WhatsApp" })).toBeNull();
  });
});

describe("Telegram account settings", () => {
  it("requests the proof on the Telegram endpoint and opens the originating bot", async () => {
    const token = "b".repeat(64);
    const proof = "a".repeat(24);
    vi.mocked(productApiRequest).mockImplementation(async path => path === "/telegram/claim"
      ? { command: "LINK " + proof } : { available: true, connected: false, botUsername: "EdutuTestBot" });
    render(<MemoryRouter initialEntries={["/telegram#link=" + token]}><MessagingSettingsPage channel="telegram" /></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "Edutu on Telegram" })).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Get linking code" }));
    expect(await screen.findByRole("link", { name: "Open chat" })).toHaveAttribute("href", "https://t.me/EdutuTestBot?start=link_" + proof);
    expect(productApiRequest).toHaveBeenCalledWith("/telegram/claim", "clerk-token", {
      method: "POST", body: JSON.stringify({ token }), maxAttempts: 1,
    });
  });

  it("lets the learner initiate linking and rejects malformed bot usernames", async () => {
    vi.mocked(productApiRequest).mockResolvedValue({ available: true, connected: false, botUsername: "EdutuTestBot" });
    const view = render(<MemoryRouter><MessagingSettingsPage channel="telegram" /></MemoryRouter>);
    expect(await screen.findByRole("link", { name: "Connect Telegram" })).toHaveAttribute("href", "https://t.me/EdutuTestBot?start=link");
    view.unmount();
    vi.mocked(productApiRequest).mockResolvedValue({ available: true, connected: false, botUsername: "example.com/path" });
    render(<MemoryRouter><MessagingSettingsPage channel="telegram" /></MemoryRouter>);
    await screen.findByText(/Connect your Telegram chat/);
    expect(screen.queryByRole("link", { name: "Connect Telegram" })).toBeNull();
  });
});
