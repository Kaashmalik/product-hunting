import type { Metadata } from 'next';
import { Article } from '@/components/Article';
import { Contact } from '@/components/Contact';

export const metadata: Metadata = { title: 'Security · MTK Prospect AI' };

export default function SecurityPage() {
  return (
    <Article
      title="Security"
      updated="25 December 2026"
      sections={[
        ['Your company’s data', ['Every request is tied to the company of the person who is signed in, and automatic tests with two companies check that neither can see or change the other’s data. The database is closed to everyone except our own server.']],
        ['Signing in', ['Passwords are stored scrambled. Guesses are limited. Two-step sign-in is available to everyone, and an owner can require it for the whole company. Removing someone signs them out at once.']],
        ['Secrets', ['CRM tokens, signing secrets, two-step secrets and concept links are encrypted before they are stored. Signing secrets are shown once.']],
        ['Opening websites', ['Checks only open public web addresses, never private networks, with limits on size, time and redirects. They follow robots.txt.']],
        ['AI', ['Business details and website findings are sent to Anthropic only when you ask for a draft. A draft that states something the check did not find is thrown away. Your spending limit is checked before each call.']],
        ['What we do not claim', ['We hold no security certificate such as SOC 2 or ISO 27001, and no outside firm has tested the app yet.']],
      ]}
    >
      <Contact lead="To report a problem, write to" />
    </Article>
  );
}
