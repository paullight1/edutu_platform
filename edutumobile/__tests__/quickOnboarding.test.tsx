import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { QuickOnboarding } from '../components/QuickOnboarding';
import { ThemeProvider } from '../components/context/ThemeContext';
import { COUNTRIES } from '../data/onboarding-data';
import { mobileOnboardingVariant, selectStudyOpportunity } from '../lib/quickOnboarding';
import { searchOpportunities } from '@edutu/core/src/services/opportunities';
import { requestBookmarkMutation } from '@edutu/core/src/services/bookmarks';
import type { Opportunity } from '@edutu/core/src/types/opportunity';

jest.mock('@edutu/core/src/services/opportunities', () => ({ searchOpportunities: jest.fn() }));
jest.mock('@edutu/core/src/services/bookmarks', () => ({ requestBookmarkMutation: jest.fn() }));
const country = COUNTRIES.find(c => c.code === 'NG')!;
const opportunity = { id: 'opp', title: 'Undergraduate award', deadline: '2099-05-11',
  eligibility: { countries: ['Nigeria'] }, tags: [] } as unknown as Opportunity;

function screen() {
  const leave = jest.fn();
  const view = render(<ThemeProvider><QuickOnboarding userId="learner" country={country} goal="BSc"
    getToken={jest.fn()} setCountry={jest.fn()} setGoal={jest.fn()} onFinish={leave} leaving={false} /></ThemeProvider>);
  return { ...view, leave };
}

describe('quick onboarding pilot', () => {
  it('keeps the default flow and gives pilot accounts a stable assignment', () => {
    expect(mobileOnboardingVariant('abc', 'off')).toBeUndefined();
    expect(mobileOnboardingVariant('', 'pilot')).toBeUndefined();
    expect(mobileOnboardingVariant('abc', 'pilot')).toEqual(mobileOnboardingVariant('abc', 'pilot'));
    expect(new Set(['a', 'b', 'c', 'd'].map(id => mobileOnboardingVariant(id, 'pilot'))).size).toBe(2);
  });

  it('requires a future deadline, an open date, the study level and an explicit country scope', () => {
    const rows = [{ ...opportunity, deadline: null }, { ...opportunity, deadline: '2020-01-01' },
      { ...opportunity, openDate: '2099-01-04' }, { ...opportunity, title: 'Doctoral award' },
      { ...opportunity, eligibility: { countries: ['United States'] } }, { ...opportunity, eligibility: {} }];
    expect(selectStudyOpportunity(rows, country, 'BSc', Date.parse('2030-01-03'))).toBeNull();
    expect(selectStudyOpportunity([opportunity], country, 'BSc')?.worldwide).toBe(false);
  });

  it.each([
    [true, false, 'Saved to your opportunities.'],
    [false, true, 'Save pending. Edutu will retry when connected.'],
    [false, false, 'Could not save this opportunity.'],
  ] as const)('reports the server or queue result after saving (%s,%s)', async (confirmed, pending, message) => {
    jest.mocked(searchOpportunities).mockResolvedValue([opportunity]);
    jest.mocked(requestBookmarkMutation).mockResolvedValue({ saved: confirmed, confirmed, pending, operation: 'save', error: null });
    const view = screen();
    fireEvent.press(view.getByText('Find an opportunity'));
    expect(await view.findByText('Undergraduate award')).toBeTruthy();
    expect(view.getByText(/includes Nigeria/)).toBeTruthy();
    expect(view.getByText(/2099/)).toBeTruthy();
    fireEvent.press(view.getByText('Save opportunity'));
    expect(await view.findByText(message)).toBeTruthy();
    expect(requestBookmarkMutation).toHaveBeenCalledWith(null, 'learner', 'opp', 'save', expect.any(Function),
      { platform: 'mobile', onboardingVariant: 'quick' });
    fireEvent.press(view.getByText('Continue to Edutu'));
    expect(view.leave).toHaveBeenCalledTimes(1);
  });

  it('allows retry and continuing with an unfinished profile after an unsuccessful search', async () => {
    jest.mocked(searchOpportunities).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    const view = screen();
    fireEvent.press(view.getByText('Find an opportunity'));
    fireEvent.press(await view.findByText('Try searching again'));
    expect(await view.findByText(/couldn’t find a listing/)).toBeTruthy();
    fireEvent.press(view.getByText('Continue to Edutu'));
    expect(view.leave).toHaveBeenCalled();
  });
});
