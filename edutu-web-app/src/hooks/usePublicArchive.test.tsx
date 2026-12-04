import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fetchPublicArchive } from "../services/opportunities";
import { usePublicArchive } from "./usePublicArchive";

vi.mock("../services/opportunities", () => ({ fetchPublicArchive: vi.fn() }));

it("restores a recently viewed public category immediately and refreshes it on demand", async () => {
  const fetchPage = vi.mocked(fetchPublicArchive);
  fetchPage.mockResolvedValueOnce({ data: [], total: 2 }).mockResolvedValueOnce({ data: [], total: 3 });
  const initial = renderHook(() => usePublicArchive(1, "fellowships", ""));
  await waitFor(() => expect(initial.result.current.total).toBe(2));
  initial.unmount();

  const revisit = renderHook(() => usePublicArchive(1, "fellowships", ""));
  expect(revisit.result.current.loading).toBe(false);
  expect(revisit.result.current.total).toBe(2);
  expect(fetchPage).toHaveBeenCalledTimes(1);
  act(() => revisit.result.current.refresh());
  await waitFor(() => expect(revisit.result.current.total).toBe(3));
  expect(fetchPage).toHaveBeenCalledTimes(2);
});
