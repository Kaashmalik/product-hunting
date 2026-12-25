import { price, total, type Proposal } from '@/lib/proposal';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The page the customer gets, on screen and on paper. */
export function ProposalDocument({ p, from, to, about, address, date, approved }: { p: Proposal; from: string; to: string; about: string | null; address: string | null; date: string; approved: boolean }) {
  const priced = p.items.some((i) => i.price !== null);
  const open = priced && p.items.some((i) => i.price === null);
  return (
    <article className="relative">
      {!approved && <p className="mb-8 border-2 border-attention px-4 py-2 text-center font-display text-lg font-bold text-attention">Draft, not approved. Do not send.</p>}
      <header className="flex flex-wrap justify-between gap-6">
        <div>
          <p className="font-display text-lg font-bold">{from}</p>
          {address && <p className="mt-1 max-w-xs whitespace-pre-line text-sm text-fg-muted">{address}</p>}
        </div>
        <div className="text-sm sm:text-end">
          <p>{day(date)}</p>
          <p className="text-fg-muted">For {to}</p>
        </div>
      </header>
      <h1 className="mt-10 max-w-xl break-words text-3xl font-bold">{p.title}</h1>
      <p className="mt-4 max-w-2xl whitespace-pre-line break-words">{p.intro}</p>
      <h2 className="mt-8 text-lg font-semibold">What we will do</h2>
      <table className="mt-2 w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th>Work</th>
            {priced && <th>Price</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line border-y border-line-strong">
          {p.items.map((i, n) => (
            <tr key={n} className="align-top [break-inside:avoid]">
              <td className="whitespace-pre-line break-words py-3 pe-6">{i.text}</td>
              {priced && <td className="whitespace-nowrap py-3 text-end font-medium">{i.price === null ? 'To be agreed' : price(i.price, p.currency)}</td>}
            </tr>
          ))}
        </tbody>
        {priced && (
          <tfoot>
            <tr>
              <th scope="row" className="py-3 pe-6 text-start font-semibold">
                {open ? 'Total of the priced lines' : 'Total'}
              </th>
              <td className="whitespace-nowrap py-3 text-end font-display text-lg font-bold">{price(total(p), p.currency)}</td>
            </tr>
          </tfoot>
        )}
      </table>
      <h2 className="mt-8 text-lg font-semibold">Next step</h2>
      <p className="mt-2 max-w-2xl whitespace-pre-line break-words">{p.next_step}</p>
      {p.valid_until && <p className="mt-4 text-sm text-fg-muted">This offer is open until {day(p.valid_until)}.</p>}
      {about && <p className="mt-10 max-w-2xl whitespace-pre-line border-t border-line pt-4 text-sm text-fg-muted">{about}</p>}
    </article>
  );
}
