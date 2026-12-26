import type { Metadata } from 'next';
import { Article } from '@/components/Article';
import { Contact } from '@/components/Contact';

export const metadata: Metadata = { title: 'Privacy · MTK Prospect AI' };

export default function PrivacyPage() {
  return (
    <Article
      title="Privacy"
      updated="26 December 2026"
      sections={[
        ['Who we are', ['MTK Prospect AI is run by MTK Codex. Companies use it to find and assess other businesses. Each company decides which businesses it adds and why; we store and process that information for them.']],
        ['People who use the app', ['We keep your name, email, role, a scrambled form of your password, when you were last active, which kind of device you are signed in on, and a log of what you did. We use a sign-in cookie, a cookie that remembers a browser you signed in with, and no advertising or tracking cookies.']],
        ['Businesses in our customers’ lists', ['We keep business details such as name, trade, address, phone, email and website, where they came from, what a website check found, our customers’ decisions, notes, tasks and proposals, and the deal stage their CRM reports. They come from our customers’ own lists, OpenStreetMap and the businesses’ own websites.', 'If you do not want to be contacted, tell the company that wrote to you, or tell us and we will pass it on. That company then keeps a scrambled form of your phone, email, website and business name, only to recognise you and leave you out if you are added again.']],
        ['Services we rely on', ['Supabase stores the data and Vercel runs the app. An email service delivers invitations, password links and security notices to people who use the app; it receives their address and the message. When a customer asks for an AI draft, business details and website findings are sent to Anthropic, which may keep them for up to 30 days. When a customer connects a CRM, prospects they choose are sent there. Business searches send only a trade and a city to an OpenStreetMap server.']],
        ['How long we keep it', ['Activity logs for 2 years, records of searches and checks for 1 year, error logs and records of emails we sent for 90 days, and concept pages for 90 days after they end. The scrambled do-not-contact list stays when a business is deleted, because it is what keeps you out. Everything else stays until the customer deletes it or closes the account and asks us to delete it.']],
        ['Your choices', ['You can ask to see, correct or delete information about you.']],
      ]}
    >
      <Contact lead="Write to" />
    </Article>
  );
}
