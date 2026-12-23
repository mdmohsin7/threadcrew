import type { SVGProps } from "react";

export function ThreadcrewMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      viewBox="104 124 304 284"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      stroke="currentColor"
      strokeWidth={52}
      strokeLinecap="round"
    >
      <path d="M136 156H376" />
      <path d="M256 156V376" />
      <path d="M136 156V256" opacity={0.55} />
      <path d="M376 156V316" opacity={0.55} />
    </svg>
  );
}
