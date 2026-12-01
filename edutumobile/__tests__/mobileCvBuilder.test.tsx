import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, Image } from 'react-native';

type CVTemplate = {
  id: string;
  name: string;
  category: string;
  description: string;
  structure_json: Record<string, unknown>;
  is_premium: boolean;
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
};

type UserCV = {
  id: string;
  user_id: string;
  template_id: string | null;
  name: string;
  data_json: Record<string, any>;
  is_primary: boolean;
  match_score: number;
  target_opportunity_id?: string;
  created_at: string;
  updated_at: string;
};

type Opportunity = {
  id: string;
  title: string;
  organization: string;
  category: string;
  matchReasons?: string[];
};

const mockPush = jest.fn();
const mockAlert = jest.spyOn(Alert, 'alert');
const mockImagePrefetch = jest.spyOn(Image, 'prefetch').mockResolvedValue(undefined as never);
const mockUserState = {
  user: { id: 'user-1', fullName: 'Amina Okafor' },
  isLoaded: true,
};

const mockFetchCVTemplates = jest.fn();
const mockFetchUserCVs = jest.fn();
const mockGetCvTrialStatus = jest.fn();
const mockUseProStatus = jest.fn();
const mockCreateUserCV = jest.fn();
const mockUpdateUserCV = jest.fn();
const mockDeleteUserCV = jest.fn();
const mockShareCV = jest.fn();
const mockExportCVAsPdf = jest.fn().mockResolvedValue({ ok: true, mode: 'pdf' });
const mockExportCVAsText = jest.fn().mockResolvedValue({ ok: true, mode: 'text' });
const mockGenerateAICVDraft = jest.fn();
const mockTailorCVForOpportunity = jest.fn();
const mockUseCVTrial = jest.fn();
const mockFetchOpportunities = jest.fn();

let mockTemplates: CVTemplate[] = [];
let mockUserCVs: UserCV[] = [];
let mockProStatus = { isPro: false, cvTrialUsed: false };
let mockOpportunities: Opportunity[] = [];

const { createSupabaseMock } = require('../test-utils/supabaseMock');
const mockSupabase = createSupabaseMock();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, canGoBack: () => false, back: jest.fn(), replace: jest.fn() }),
}));

jest.mock('@clerk/clerk-expo', () => ({
  useUser: () => mockUserState,
  useAuth: () => ({
    getToken: jest.fn(async () => 'test-token'),
    userId: 'user-1',
    isSignedIn: true,
    signOut: jest.fn(),
  }),
}));

jest.mock('../components/context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      background: '#FFFFFF',
      foreground: '#111827',
      card: '#FFFFFF',
      border: '#E5E7EB',
      primary: '#2563EB',
      accent: '#2563EB',
    },
  }),
}));

jest.mock('../components/ui/ScreenHeader', () => ({
  ScreenHeader: ({ title, showBack, right }: { title: string; showBack?: boolean; right?: React.ReactNode }) => {
    const React = require('react');
    const { Text, View } = require('react-native');
    return (
      <View>
        {showBack ? <Text>Back</Text> : null}
        <Text>{title}</Text>
        {right}
      </View>
    );
  },
}));

jest.mock('../components/ui/BrandedLoader', () => ({
  BrandedLoader: ({ label }: { label?: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>{label || 'Loading'}</Text>;
  },
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../lib/supabase', () => ({
  supabase: mockSupabase,
}));

jest.mock('../lib/exportCv', () => ({
  exportCVAsPdf: (...args: unknown[]) => mockExportCVAsPdf(...args),
  exportCVAsText: (...args: unknown[]) => mockExportCVAsText(...args),
  buildExportName: () => 'Edutu CV',
}));

jest.mock('@edutu/core/src/services/opportunities', () => ({
  fetchOpportunities: (...args: unknown[]) => mockFetchOpportunities(...args),
}), { virtual: true });

const mockImportUpload = jest.fn();
const mockFilePicker = jest.fn();
const mockUploadFile = jest.fn();
const mockEditorRequest = jest.fn();
jest.mock('expo-document-picker', () => ({ getDocumentAsync: (...args: unknown[]) => mockFilePicker(...args) }));
jest.mock('@edutu/core/src/services/uploads', () => ({
  inferDocumentMimeType: () => 'application/pdf', uploadDocument: (...args: unknown[]) => mockUploadFile(...args),
}));
jest.mock('@edutu/core/src/services/productApi', () => ({
  ...jest.requireActual('@edutu/core/src/services/productApi'),
  requestProductApi: (...args: unknown[]) => mockEditorRequest(...args),
}));
jest.mock('@edutu/core/src/services/cv', () => ({
  importUploadedCv: (...args: unknown[]) => mockImportUpload(...args),
  fetchCVTemplates: (...args: unknown[]) => mockFetchCVTemplates(...args),
  fetchUserCVs: (...args: unknown[]) => mockFetchUserCVs(...args),
  getCvTrialStatus: (...args: unknown[]) => mockGetCvTrialStatus(...args),
  createUserCV: (...args: unknown[]) => mockCreateUserCV(...args),
  updateUserCV: (...args: unknown[]) => mockUpdateUserCV(...args),
  deleteUserCV: (...args: unknown[]) => mockDeleteUserCV(...args),
  shareCV: (...args: unknown[]) => mockShareCV(...args),
  generateCVDraftWithAI: (...args: unknown[]) => mockGenerateAICVDraft(...args),
  importLinkedInFromFile: jest.fn(async () => ({ ok: true })),
  improveCVSummaryWithAI: jest.fn(async () => ({ summary: 'Improved summary.' })),
  tailorCVForOpportunity: (...args: unknown[]) => mockTailorCVForOpportunity(...args),
  generateCoverLetterWithAI: jest.fn(async () => 'Mock cover letter.'),
  useCVTrial: (...args: unknown[]) => mockUseCVTrial(...args),
}), { virtual: true });

jest.mock('@edutu/core/src/hooks/useProStatus', () => ({
  useProStatus: (...args: unknown[]) => mockUseProStatus(...args),
}), { virtual: true });

jest.mock('lucide-react-native', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return new Proxy(
    { __esModule: true },
    {
      get: (_target, prop) => {
        if (prop === '__esModule') return true;
        if (typeof prop === 'string') {
          return () => <Text>{prop}</Text>;
        }
        return undefined;
      },
    },
  );
});

const CVBuilderScreen = require('../app/(app)/cv/index').default;

function findTouchable(node: any) {
  let current = node;
  while (current && !current.props?.onPress) {
    current = current.parent;
  }
  if (!current) {
    throw new Error('Could not find a pressable ancestor');
  }
  return current;
}

/** Presses a wizard progress dot by its accessibility label (the step title). */
function jumpToStep(getByLabelText: (label: string) => any, stepTitle: string) {
  act(() => {
    findTouchable(getByLabelText(stepTitle)).props.onPress?.();
  });
}

function pressByText(getByText: (text: string) => any, label: string) {
  act(() => {
    findTouchable(getByText(label)).props.onPress?.();
  });
}

describe('mobile CV builder', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockAlert.mockClear();
    mockImagePrefetch.mockClear();
    mockFetchCVTemplates.mockReset().mockImplementation(() => Promise.resolve(mockTemplates));
    mockFetchUserCVs.mockReset().mockImplementation(() => Promise.resolve(mockUserCVs));
    mockGetCvTrialStatus.mockReset().mockImplementation(() =>
      Promise.resolve({ cvTrialUsed: mockProStatus.cvTrialUsed }),
    );
    mockUseProStatus.mockReset().mockImplementation(() => ({
      isPro: mockProStatus.isPro,
      isLoading: false,
      proSince: null,
      subscriptionId: null,
      refreshStatus: jest.fn(),
    }));
    mockCreateUserCV.mockReset().mockResolvedValue({ id: 'cv-new', user_id: 'user-1' });
    mockUpdateUserCV.mockReset().mockResolvedValue({ id: 'cv-1' });
    mockDeleteUserCV.mockReset().mockResolvedValue(undefined);
    mockShareCV.mockReset().mockResolvedValue(undefined);
    mockGenerateAICVDraft.mockReset().mockResolvedValue({
      cv: {
        header: { full_name: 'Amina Okafor', email: 'amina@example.com', phone: '', location: 'Lagos', linkedin: 'https://linkedin.com/in/amina' },
        summary: 'Draft summary',
        experience: [],
        education: [],
        skills: ['Research', 'Writing'],
        projects: [],
        achievements: [],
        research: [],
        publications: [],
        references: [],
        transactions: [],
      },
      suggestions: ['Add measurable impact', 'Expand your education section'],
      source: 'ai',
    });
    mockTailorCVForOpportunity.mockReset().mockResolvedValue({
      tailored_cv: {
        header: { full_name: 'Amina Okafor', email: 'amina@example.com', phone: '', location: 'Lagos', linkedin: '' },
        summary: 'Tailored summary',
        experience: [],
        education: [],
        skills: ['Research'],
        projects: [],
        achievements: [],
        research: [],
        publications: [],
        references: [],
        transactions: [],
      },
      match_score: 82,
      improvements: ['Tailored summary toward the opportunity.'],
      matched_keywords: ['research'],
      missing_keywords: ['leadership'],
    });
    mockUseCVTrial.mockReset().mockResolvedValue(true);
    mockFetchOpportunities.mockReset().mockImplementation(() => Promise.resolve(mockOpportunities));

    mockTemplates = [];
    mockUserCVs = [];
    mockProStatus = { isPro: false, cvTrialUsed: false };
    mockOpportunities = [];
  });

  it('imports two separate CVs even when a third file in the batch is unreadable', async () => {
    mockFilePicker.mockResolvedValue({ canceled: false, assets: ['Materials', 'Unreadable', 'Research'].map(name => ({
      name: name + '.pdf', uri: 'file:///' + name + '.pdf', mimeType: 'application/pdf',
    })) });
    mockUploadFile.mockImplementation(async (file: { name: string }) => ({
      uploadId: file.name, parseStatus: file.name === 'Unreadable.pdf' ? 'failed' : 'done',
    }));
    mockImportUpload.mockImplementation(async (id: string) => ({ cv: { summary: id } }));
    mockEditorRequest.mockImplementation(async (_path, options) => {
      const { name } = JSON.parse(options.body);
      return { id: name, name, updatedAt: '2026-12-01T00:00:00Z' };
    });
    const screen = render(<CVBuilderScreen />);
    fireEvent.press(await screen.findByText('Import CV files'));
    await waitFor(() => expect(mockEditorRequest).toHaveBeenCalledTimes(2));
    expect(mockFilePicker.mock.calls[0][0].multiple).toBe(true);
    expect(mockEditorRequest.mock.calls.map(([path, options]) => [path, JSON.parse(options.body)])).toEqual([
      ['/cv/editor', { name: 'Materials', data: { summary: 'Materials.pdf' } }],
      ['/cv/editor', { name: 'Research', data: { summary: 'Research.pdf' } }],
    ]);
  });

  it('creates a CV from a free template, then saves and shares it', async () => {
    mockTemplates = [
      {
        id: 't-free',
        name: 'Modern Professional',
        category: 'Professional',
        description: 'Free template',
        structure_json: {},
        is_premium: false,
        thumbnail_url: null,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
      {
        id: 't-premium',
        name: 'Premium Scholar',
        category: 'Academic',
        description: 'Premium template',
        structure_json: {},
        is_premium: true,
        thumbnail_url: null,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
    ];

    const { getByLabelText, getByText } = render(<CVBuilderScreen />);

    await waitFor(() => expect(getByText('Modern Professional')).toBeTruthy());
    pressByText(getByText, 'Modern Professional');

    fireEvent.press(getByText(/^Use template$/i));
    // The editor is now a five-step wizard; step one is "Your details".
    await waitFor(() => expect(getByText('Your details')).toBeTruthy());

    // Jump straight to the last step via its progress dot, then finish.
    jumpToStep(getByLabelText, 'Projects & awards');
    pressByText(getByText, 'Preview & Save');
    await waitFor(() =>
      expect(mockCreateUserCV).toHaveBeenCalledWith(
        mockSupabase,
        'user-1',
        expect.objectContaining({
          name: 'My CV',
          template_id: 't-free',
        }),
      ),
    );

    // Export now lives on the preview screen, which "Preview & Save" opens.
    await waitFor(() => expect(getByText('Back to Edit')).toBeTruthy());
    pressByText(getByText, 'PDF');
    await waitFor(() =>
      expect(mockExportCVAsPdf).toHaveBeenCalledWith(
        expect.objectContaining({
          template_id: 't-free',
          name: 'My CV',
        }),
        // Untailored CV → no opportunity context in the export filename, and
        // the export carries the chosen template's design.
        expect.objectContaining({
          tailoredTo: undefined,
          design: expect.objectContaining({ slug: expect.any(String) }),
        }),
      ),
    );
  });

  it('edits an existing CV and persists the update payload', async () => {
    mockTemplates = [
      {
        id: 't-free',
        name: 'Modern Professional',
        category: 'Professional',
        description: 'Free template',
        structure_json: {},
        is_premium: false,
        thumbnail_url: null,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
    ];
    mockUserCVs = [
      {
        id: 'cv-1',
        user_id: 'user-1',
        template_id: 't-free',
        name: 'Draft CV',
        data_json: {
          header: {
            full_name: 'Amina Okafor',
            email: 'amina@example.com',
            phone: '',
            location: 'Lagos',
            linkedin: '',
            portfolio: '',
            website: '',
          },
          summary: '',
          experience: [],
          education: [],
          skills: [],
          projects: [],
          achievements: [],
          research: [],
          publications: [],
          references: [],
          transactions: [],
        },
        is_primary: true,
        match_score: 0,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
    ];

    const { getByDisplayValue, getByLabelText, getByText } = render(<CVBuilderScreen />);

    await waitFor(() => expect(getByText('Draft CV')).toBeTruthy());
    pressByText(getByText, 'Draft CV');
    await waitFor(() => expect(getByText('Your details')).toBeTruthy());

    fireEvent.changeText(getByDisplayValue('Draft CV'), 'Scholarship CV');
    jumpToStep(getByLabelText, 'Projects & awards');
    pressByText(getByText, 'Preview & Save');

    await waitFor(() =>
      expect(mockUpdateUserCV).toHaveBeenCalledWith(
        mockSupabase,
        'cv-1',
        expect.objectContaining({
          id: 'cv-1',
          name: 'Scholarship CV',
        }),
        'user-1',
      ),
    );
  });

  it('unlocks premium templates, activates the trial, and generates a draft from LinkedIn', async () => {
    mockTemplates = [
      {
        id: 't-free',
        name: 'Modern Professional',
        category: 'Professional',
        description: 'Free template',
        structure_json: {},
        is_premium: false,
        thumbnail_url: null,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
      {
        id: 't-premium',
        name: 'Premium Scholar',
        category: 'Academic',
        description: 'Premium template',
        structure_json: {},
        is_premium: true,
        thumbnail_url: null,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
    ];

    const { getByPlaceholderText, getByText } = render(<CVBuilderScreen />);

    await waitFor(() => expect(getByText('Build faster')).toBeTruthy());
    pressByText(getByText, 'Premium Scholar');
    expect(getByText('Unlock Template')).toBeTruthy();

    pressByText(getByText, 'Unlock Template');
    await waitFor(() => expect(getByText('Unlock Premium Scholar template')).toBeTruthy());

    pressByText(getByText, 'Try Free for 7 Days');
    await waitFor(() => expect(mockUseCVTrial).toHaveBeenCalledWith(mockSupabase, 'user-1'));
    expect(mockAlert).toHaveBeenCalledWith(
      'Trial Activated',
      'You now have access to Pro features for 7 days!',
    );

    pressByText(getByText, 'Import from LinkedIn');
    fireEvent.changeText(
      getByPlaceholderText('https://linkedin.com/in/username'),
      'https://linkedin.com/in/amina',
    );
    pressByText(getByText, 'Generate CV');

    await waitFor(() =>
      expect(mockGenerateAICVDraft).toHaveBeenCalledWith(
        mockSupabase,
        'user-1',
        expect.objectContaining({
          linkedInUrl: 'https://linkedin.com/in/amina',
          prompt: 'scholarships, internships, and early-career opportunities',
        }),
      ),
    );
    await waitFor(() => expect(getByText('Your details')).toBeTruthy());
    // The AI-draft outcome now surfaces as a branded bottom sheet (not a
    // system Alert) with the suggestions as individual rows.
    await waitFor(() => expect(getByText('AI draft ready')).toBeTruthy());
    expect(getByText('Add measurable impact')).toBeTruthy();
    expect(getByText('Expand your education section')).toBeTruthy();
    pressByText(getByText, 'Got it');
    expect(mockAlert).not.toHaveBeenCalledWith(
      'AI draft ready',
      expect.anything(),
    );
  });

  it('opens the tailoring modal and applies a selected opportunity', async () => {
    mockTemplates = [
      {
        id: 't-free',
        name: 'Modern Professional',
        category: 'Professional',
        description: 'Free template',
        structure_json: {},
        is_premium: false,
        thumbnail_url: null,
        created_at: '2026-06-22T00:00:00.000Z',
        updated_at: '2026-06-22T00:00:00.000Z',
      },
    ];
    mockOpportunities = [
      {
        id: 'opp-1',
        title: 'Mastercard Scholarship',
        organization: 'Mastercard Foundation',
        category: 'Scholarship',
        matchReasons: ['Strong education and service fit'],
      },
    ];

    const { getByText } = render(<CVBuilderScreen />);

    await waitFor(() => expect(getByText('Build faster')).toBeTruthy());
    pressByText(getByText, 'Tailor to an opportunity');

    await waitFor(() => expect(getByText('AI CV Tailoring')).toBeTruthy());
    pressByText(getByText, 'Mastercard Scholarship');

    await waitFor(() =>
      expect(mockTailorCVForOpportunity).toHaveBeenCalledWith(
        mockSupabase,
        expect.objectContaining({
          userId: 'user-1',
          opportunityId: 'opp-1',
          currentCVData: {},
        }),
      ),
    );
    // Tailoring succeeds and surfaces a result modal (CVTailorResultModal) with
    // the match score + AI improvements instead of the old system alert.
  });
});
