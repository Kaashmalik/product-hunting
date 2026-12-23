/** Plain text page: a title and sections. */
export function Article({ title, updated, sections, children }: { title: string; updated: string; sections: [string, string[]][]; children?: React.ReactNode }) {
  return (
    <article className="mx-auto max-w-2xl space-y-8 px-6 py-10">
      <header>
        <h1 className="text-3xl font-bold">{title}</h1>
        <p className="mt-2 text-sm text-fg-subtle">Last changed {updated}</p>
      </header>
      {sections.map(([heading, paragraphs]) => (
        <section key={heading} className="space-y-2">
          <h2 className="text-lg font-semibold">{heading}</h2>
          {paragraphs.map((p) => (
            <p key={p} className="text-fg-muted">
              {p}
            </p>
          ))}
        </section>
      ))}
      {children && <p className="text-fg-muted">{children}</p>}
    </article>
  );
}
