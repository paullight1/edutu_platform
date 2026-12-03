import type React from 'react';
import {
  CheckCircle2,
  Clock,
  FolderOpen,
  Inbox,
} from 'lucide-react-native';

export type MoreFeature = {
  id: string;
  title: string;
  icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
  route: string;
};

/** Utility destinations consolidated under the bottom-nav More page. */
export const MORE_FEATURES: MoreFeature[] = [
  {
    id: 'applied',
    title: 'list.features.applied.title',
    icon: CheckCircle2,
    route: '/applied',
  },
  {
    id: 'deadlines',
    title: 'list.features.deadlines.title',
    icon: Clock,
    route: '/deadlines',
  },
  {
    id: 'documents',
    title: 'profile:view.menu.myDocuments',
    icon: FolderOpen,
    route: '/profile/documents',
  },
  {
    id: 'submissions',
    title: 'list.features.submissions.title',
    icon: Inbox,
    route: '/opportunities/submissions',
  },
];
