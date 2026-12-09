'use client';

import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Turnstile } from '@/components/ui/Turnstile';
import { TAKEDOWN_COPY as COPY, useTakedownForm } from './useTakedownForm';

export function TakedownForm() {
  const {
    domain,
    setDomain,
    email,
    setEmail,
    reason,
    setReason,
    submitted,
    error,
    disabled,
    widgetRef,
    setToken,
    handleSubmit,
  } = useTakedownForm();

  return (
    <main className="max-w-xl mx-auto px-6 pt-12 pb-32">
      <h1 className="font-display font-bold text-4xl tracking-tight">{COPY.title}</h1>
      <p className="text-ink/70 mt-3 mb-8">{COPY.intro}</p>
      {submitted ? (
        <Card>
          <p className="text-ink/80">{COPY.sent}</p>
        </Card>
      ) : (
        <Card>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="text-xs uppercase tracking-wider text-ink/50 font-semibold">
                {COPY.domain}
              </label>
              <Input
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="example.com"
                required
              />
            </div>
            <div>
              <label className="text-xs uppercase tracking-wider text-ink/50 font-semibold">
                {COPY.email}
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
              />
            </div>
            <div>
              <label className="text-xs uppercase tracking-wider text-ink/50 font-semibold">
                {COPY.reason}
              </label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                minLength={10}
                rows={4}
                className="w-full rounded-lg border border-oat bg-white px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-peach/50"
              />
            </div>
            <Turnstile ref={widgetRef} onToken={setToken} />
            <Button type="submit" disabled={disabled}>
              {COPY.submit}
            </Button>
            {error && <div className="text-warning text-sm">{error}</div>}
          </form>
        </Card>
      )}
    </main>
  );
}
