export function contact(): string | null {
  return process.env.SUPPORT_CONTACT && process.env.SUPPORT_CONTACT.includes("@") ? process.env.SUPPORT_CONTACT : null;
}

export function ContactLine() {
  const c = contact();
  return c ? <a className="link" href={`mailto:${c}`}>{c}</a> : <a className="link" href="https://github.com/winsznx/skyback/issues">GitHub issues</a>;
}
