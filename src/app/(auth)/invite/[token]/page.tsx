import type { Metadata } from 'next';
import Link from 'next/link';
import { InviteForm } from '@/components/auth/AuthForms';
import { systemDb } from '@/lib/server/db';
import { hashToken } from '@/lib/server/session';

export const metadata: Metadata = { title: 'Join your team · MTK Prospect AI', referrer: 'no-referrer' };

type InviteRow = { email: string; expires_at: string; accepted_at: string | null; member_id: string | null; tenants: { name: string } | null };

async function openInvite(token: string): Promise<InviteRow | null> {
  if (token.length < 20 || token.length > 100) return null;
  const invite = await systemDb
    .one<InviteRow>('invites', { token_hash: `eq.${hashToken(token)}`, select: 'email,expires_at,accepted_at,member_id,tenants(name)' })
    .catch(() => null);
  return invite && !invite.accepted_at && new Date(invite.expires_at).getTime() > Date.now() ? invite : null;
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await openInvite(token);
  if (!invite) {
    return (
      <>
        <h1 className="mb-2 text-2xl font-bold">This link has expired</h1>
        <p className="text-sm text-fg-muted">Ask your company’s owner to send you a new invitation. If you already joined, sign in. If you forgot your password, ask for a new link.</p>
        <Link href="/login" className="mt-6 inline-block text-sm font-semibold text-brand">
          Go to sign in
        </Link>
        <Link href="/forgot" className="ms-6 mt-6 inline-block text-sm font-semibold text-brand">
          Forgot your password?
        </Link>
      </>
    );
  }
  return (
    <>
      <h1 className="mb-1 text-2xl font-bold">{invite.member_id ? 'Choose a new password' : `Join ${invite.tenants?.name ?? 'your team'}`}</h1>
      <p className="mb-6 text-sm text-fg-muted">{invite.member_id ? 'This signs you out everywhere. Then sign in with the new password.' : 'Set your name and password to start working on prospects.'}</p>
      <InviteForm token={token} email={invite.email} reset={Boolean(invite.member_id)} />
    </>
  );
}
