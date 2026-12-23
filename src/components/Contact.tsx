/** The public contact address from CONTACT_EMAIL. Shows nothing until it is set. Server components only. */
export function Contact({ lead }: { lead: string }) {
  const address = (process.env.CONTACT_EMAIL || '').trim();
  if (!address) return null;
  return (
    <>
      {lead}{' '}
      <a href={`mailto:${address}`} className="font-semibold text-brand">
        {address}
      </a>
      .
    </>
  );
}
