import { useState, type FormEvent } from 'react';
import { backendFetchJson } from '../lib/backend';

const plans = ['lite', 'pro', 'scholar'] as const;
type Limit = { monthlyLimit: number | null };
type PlanLimit = Limit & { tier: typeof plans[number] };

export function AutoApplyLimits({ userId }: { userId?: string }) {
    const [records, setRecords] = useState<Record<string, string> | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const targets = userId ? [userId] : plans;
    const prefix = '/admin/auto-apply';

    async function load() {
        setBusy(true);
        setMessage('');
        try {
            if (userId) {
                const { monthlyLimit } = await backendFetchJson<Limit>(`${prefix}/users/${encodeURIComponent(userId)}`);
                setRecords({ [userId]: monthlyLimit?.toString() ?? '' });
            } else {
                const limits = await backendFetchJson<PlanLimit[]>(`${prefix}/plans`);
                setRecords(Object.fromEntries(limits.map(item => [item.tier, item.monthlyLimit?.toString() ?? ''])));
            }
        } catch {
            setMessage('Could not load Auto Apply limits. Check your access and try again.');
        } finally {
            setBusy(false);
        }
    }

    async function save(event: FormEvent<HTMLFormElement>, target: string) {
        event.preventDefault();
        if (!records || busy) return;
        const value = records[target]?.trim() || '';
        const monthlyLimit = value ? Number(value) : null;
        if (monthlyLimit !== null && (!Number.isInteger(monthlyLimit) || monthlyLimit < 3 || monthlyLimit > 1000)) {
            setMessage('Enter a whole number from 3 to 1,000, or leave the field blank to use the default.');
            return;
        }
        setBusy(true);
        setMessage('');
        try {
            const collection = userId ? 'users' : 'plans';
            const response = await backendFetchJson<Limit>(`${prefix}/${collection}/${encodeURIComponent(target)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ monthlyLimit }),
            });
            setRecords(current => ({ ...current, [target]: response.monthlyLimit?.toString() ?? '' }));
            setMessage('Monthly allowance saved.');
        } catch {
            setMessage('Could not save this allowance. Try again.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <section className="card" style={{ padding: 16, marginBottom: 20 }}>
            <h3 style={{ margin: '0 0 8px' }}>Auto Apply monthly allowance</h3>
            <p style={{ marginTop: 0, color: 'var(--text-secondary)' }}>
                {userId ? 'Leave blank to use the learner’s plan allowance.' : 'Leave blank to give the plan the default of three attempts per month.'}
            </p>
            {records ? targets.map(target => (
                <form key={target} onSubmit={event => void save(event, target)}
                    style={{ display: 'flex', alignItems: 'end', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                    <label style={{ display: 'grid', gap: 4 }}>
                        {userId ? 'Learner allowance' : `${target[0].toUpperCase()}${target.slice(1)} allowance`}
                        <input type="number" min={3} max={1000} step={1} disabled={busy}
                            value={records[target] ?? ''}
                            onChange={event => setRecords({ ...records, [target]: event.target.value })} />
                    </label>
                    <button type="submit" className="btn btn-secondary" disabled={busy}>Save allowance</button>
                </form>
            )) : <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void load()}>
                {busy ? 'Loading…' : 'Manage allowance'}
            </button>}
            {message && <p role="status">{message}</p>}
        </section>
    );
}
