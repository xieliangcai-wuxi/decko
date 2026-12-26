import type { SVGProps } from "react";

export type CardSuit = "spades" | "hearts" | "diamonds" | "clubs" | "wild";

interface SuitIconProps extends SVGProps<SVGSVGElement> {
  suit: CardSuit;
}

export function isRedSuit(suit: CardSuit): boolean {
  return suit === "hearts" || suit === "diamonds";
}

export function formatRank(rank: number): string {
  switch (rank) {
    case 11:
      return "J";
    case 12:
      return "Q";
    case 13:
      return "K";
    case 14:
      return "A";
    default:
      return String(rank);
  }
}

export function SuitIcon({ suit, className = "w-4 h-4", ...props }: SuitIconProps) {
  switch (suit) {
    case "hearts":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={className}
          aria-hidden="true"
          {...props}
        >
          <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
        </svg>
      );
    case "diamonds":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={className}
          aria-hidden="true"
          {...props}
        >
          <path d="M12 2L20.5 12L12 22L3.5 12L12 2Z" />
        </svg>
      );
    case "spades":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={className}
          aria-hidden="true"
          {...props}
        >
          <path d="M12 2C9 6.5 3.5 10.2 3.5 14.3c0 2.6 2 4.4 4.3 4.4 1.4 0 2.5-.6 3.3-1.6-.2 1.8-.9 3.4-2.4 4.4h6.6c-1.5-1-2.2-2.6-2.4-4.4.8 1 1.9 1.6 3.3 1.6 2.3 0 4.3-1.8 4.3-4.4C20.5 10.2 15 6.5 12 2z" />
        </svg>
      );
    case "clubs":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={className}
          aria-hidden="true"
          {...props}
        >
          <path d="M12 2.5a3.7 3.7 0 0 0-3.7 3.7c0 1.2.6 2.3 1.5 3a3.9 3.9 0 0 0-6.3 3.1A3.8 3.8 0 0 0 7.3 16c1.5 0 2.8-.8 3.5-2-.2 2.2-1 4.2-2.6 5.5h7.6c-1.6-1.3-2.4-3.3-2.6-5.5.7 1.2 2 2 3.5 2a3.8 3.8 0 0 0 3.8-3.7 3.9 3.9 0 0 0-6.3-3.1c.9-.7 1.5-1.8 1.5-3A3.7 3.7 0 0 0 12 2.5z" />
        </svg>
      );
    case "wild":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          className={className}
          aria-hidden="true"
          {...props}
        >
          <path d="M12 2l2.6 6.8L21.5 12l-6.9 3.2L12 22l-2.6-6.8L2.5 12l6.9-3.2L12 2z" />
        </svg>
      );
  }
}
