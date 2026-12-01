const P: Record<string, JSX.Element> = {
  stack: (
    <>
      <path d="M8 2 14 5 8 8 2 5Z" />
      <path d="M2 8l6 3 6-3" />
      <path d="M2 11l6 3 6-3" />
    </>
  ),
  "x-circle": (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M6 6l4 4M10 6l-4 4" />
    </>
  ),
  "check-circle": (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M5.5 8.2 7.2 10 10.6 6.2" />
    </>
  ),
  spinner: (
    <>
      <circle cx="8" cy="8" r="6" opacity=".3" />
      <path d="M8 2a6 6 0 0 1 6 6" />
    </>
  ),
  star: <path d="M8 2.2l1.75 3.6 3.95.55-2.86 2.77.68 3.93L8 11.2l-3.52 1.85.68-3.93L2.3 6.35l3.95-.55Z" />,
  "star-fill": <path d="M8 2.2l1.75 3.6 3.95.55-2.86 2.77.68 3.93L8 11.2l-3.52 1.85.68-3.93L2.3 6.35l3.95-.55Z" fill="currentColor" />,
  gear: (
    <>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7 3.6 3.6" />
      <circle cx="8" cy="8" r="4.6" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.2" />
      <path d="M10.2 10.2 13.5 13.5" />
    </>
  ),
  refresh: (
    <>
      <path d="M13 8a5 5 0 1 1-1.5-3.6" />
      <path d="M12 1.8v2.9H9.1" />
    </>
  ),
  chart: <path d="M2.5 13.5h11M4.5 11V8M7.5 11V5M10.5 11V7M13 11V3.5" />,
  branch: (
    <>
      <circle cx="5" cy="3.5" r="1.5" />
      <circle cx="5" cy="12.5" r="1.5" />
      <circle cx="11" cy="5.5" r="1.5" />
      <path d="M5 5v6M11 7c0 2.5-6 2-6 4" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M8 4.8V8l2.2 1.4" />
    </>
  ),
  "arrow-up-right": <path d="M5.5 10.5 10.5 5.5M6.5 5.5h4v4" />,
  chevron: <path d="M6.5 4 10.5 8 6.5 12" />,
  person: (
    <>
      <circle cx="8" cy="5.5" r="2.6" />
      <path d="M3 13.5c.6-2.6 2.6-3.9 5-3.9s4.4 1.3 5 3.9" />
    </>
  ),
  github: (
    <path
      fill="currentColor"
      stroke="none"
      d="M8 1.3a6.7 6.7 0 0 0-2.1 13.1c.3 0 .5-.2.5-.4v-1.3c-1.9.4-2.3-.8-2.3-.8-.3-.8-.7-1-.7-1-.6-.4 0-.4 0-.4.7 0 1 .7 1 .7.6 1 1.6.7 2 .6 0-.4.2-.7.4-.9-1.5-.2-3-.7-3-3.3 0-.7.2-1.3.7-1.8-.1-.2-.3-.9.1-1.8 0 0 .6-.2 1.8.7a6.3 6.3 0 0 1 3.3 0c1.3-.9 1.8-.7 1.8-.7.4.9.2 1.6.1 1.8.4.5.7 1 .7 1.8 0 2.6-1.6 3.1-3 3.3.2.2.4.6.4 1.2V14c0 .2.2.5.5.4A6.7 6.7 0 0 0 8 1.3Z"
    />
  ),
  gitlab: (
    <path
      fill="currentColor"
      stroke="none"
      d="m14.6 6.6-.02-.05-1.85-4.82a.48.48 0 0 0-.91.05l-1.25 3.82H5.43L4.18 1.78a.48.48 0 0 0-.91-.05L1.42 6.55l-.02.05a3.43 3.43 0 0 0 1.14 3.96l.01.01 2.82 2.11 1.4 1.06.85.64a.57.57 0 0 0 .69 0l.85-.64 1.4-1.06 2.84-2.12a3.43 3.43 0 0 0 1.2-3.96Z"
    />
  ),
};

export function Icon({ name, className }: { name: string; className?: string }) {
  return (
    <svg
      className={`icon ${className ?? ""}`}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {P[name]}
    </svg>
  );
}
