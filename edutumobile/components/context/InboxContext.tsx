import React, { createContext, useContext } from 'react';
import { addNotificationReceivedListener } from 'expo-notifications';
import { useAuth } from '@clerk/clerk-expo';
import { useNotifications } from '@edutu/core/src/hooks/useNotifications';
import { supabase } from '../../lib/supabase';

const Inbox = createContext<ReturnType<typeof useNotifications> | null>(null);

export function InboxProvider({ children }: React.PropsWithChildren) {
  const { userId, getToken } = useAuth();
  const value = useNotifications(supabase, userId ?? null, getToken, addNotificationReceivedListener);
  return <Inbox.Provider value={value}>{children}</Inbox.Provider>;
}

export function useInbox() {
  const value = useContext(Inbox);
  if (!value) throw new Error('InboxProvider is required');
  return value;
}
