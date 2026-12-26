import type { Metadata } from 'next';
import { Article } from '@/components/Article';
import { Contact } from '@/components/Contact';

export const metadata: Metadata = { title: 'Terms · MTK Prospect AI' };

export default function TermsPage() {
  return (
    <Article
      title="Terms"
      updated="26 December 2026"
      sections={[
        ['Using the app', ['You must have the right to store and use every list you add. Do not add listings copied from Google Maps. Keep your sign-in to yourself.']],
        ['Contacting businesses', ['The app never sends messages for you. You are responsible for what you send and for following the marketing, calling and privacy laws of the places you and they are in. If someone asks you to stop, stop, and mark them in the app.']],
        ['Checks, scores and drafts', ['They come from one automatic look at a page and can be wrong. Check a finding before you rely on it or repeat it. Read and correct AI drafts before you use them.']],
        ['Concept pages', ['Only make them for real prospects. Do not pretend to be the business, and turn a page off if they ask.']],
        ['OpenStreetMap', ['Data found through OpenStreetMap is © OpenStreetMap contributors under the Open Database License. Keep that credit, and follow the license if you share the data.']],
        ['Plans and payment', ['The pilot is free. Paid plans are paid before each month or year, at the price we agreed with you in writing. We send the next invoice 7 days before. If it is not paid within 7 days after your paid time ends, new work is paused, and you can still read and export your data. You can end a plan at any time; it then runs to the end of the time you paid for. If you were invoiced after each month before, that stays so until we agree the change with you.']],
        ['Ending', ['You can stop at any time and export your data first. We may close accounts that break these terms.']],
      ]}
    >
      <Contact lead="Questions? Write to" />
    </Article>
  );
}
