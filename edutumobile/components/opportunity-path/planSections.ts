import type { ReactNode } from 'react';

export const PLAN_SECTIONS = ['overview', 'applications', 'deadlines', 'goals', 'roadmaps'] as const;
export type PlanSection = typeof PLAN_SECTIONS[number];

export function planSectionIndex(section: string | undefined): number {
  const index = PLAN_SECTIONS.findIndex((candidate) => candidate === section);
  return Math.max(0, index);
}

export type PlanPagerProps = {
  page: number;
  reducedMotion: boolean;
  onPageChange: (page: number) => void;
  renderPage: (section: PlanSection) => ReactNode;
};
