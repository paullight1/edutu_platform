import "../../i18n";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import BannerCarousel, { DEFAULT_BANNERS, type BannerAd } from "./BannerCarousel";

const banners: BannerAd[] = [
  {
    image: "/first.png",
    url: "/first",
    alt: "First promotion",
    eyebrow: "First",
    title: "Find your next open door",
    subtitle: "Matches for your goals.",
    cta: "Old CTA",
  },
  {
    image: "/second.png",
    url: "/second",
    alt: "Second promotion",
    eyebrow: "Second",
    title: "Track every deadline",
    subtitle: "Stay ready.",
  },
];

describe("BannerCarousel", () => {
  it("opens with the Android listing and then announces the upcoming iPhone release", async () => {
    render(<BannerCarousel banners={DEFAULT_BANNERS} />);
    expect(screen.getByRole("link", { name: "Edutu is now on Google Play" })).toHaveAttribute(
      "href", "https://play.google.com/store/apps/details?id=com.edutu.com",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next promotion" }));
    await waitFor(() => expect(screen.getByText("Coming soon to the App Store")).toBeVisible());
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps the next arrow but omits pagination controls and the CTA pill", async () => {
    render(<BannerCarousel banners={banners} />);

    expect(screen.queryByText("Old CTA")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tablist", { name: /dashboard promotions/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /next promotion/i }));

    expect(
      await screen.findByRole("link", { name: /track every deadline/i }),
    ).toBeInTheDocument();
  });

  it("fills its dashboard row when paired with a desktop priority card", () => {
    render(<BannerCarousel banners={banners} fillDesktopHeight />);

    const promotion = screen.getByRole("link", {
      name: /find your next open door/i,
    });
    expect(promotion).toHaveStyle({ height: "100%" });
    expect(promotion.parentElement).toHaveClass("h-full");
  });
});
