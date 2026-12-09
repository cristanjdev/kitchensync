/** KitchenSync 360 mark (same artwork as the sign-in page). Colour follows `currentColor`. */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      {/* Outer rounded square frame like ORDIQ icon */}
      <rect
        x="8"
        y="12"
        width="48"
        height="44"
        rx="9"
        stroke="currentColor"
        strokeWidth="3"
      />
      {/* Top kitchen ticket / calendar rings */}
      <path
        d="M22 8V15M32 8V15M42 8V15"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* Chef toque + sync waves inside */}
      <path
        d="M32 21C27.2 21 23.4 24.5 23.1 29C20.2 29.4 18 31.8 18 34.8C18 37.6 20 39.9 22.7 40.5V46H41.3V40.5C44 39.9 46 37.6 46 34.8C46 31.8 43.8 29.4 40.9 29C40.6 24.5 36.8 21 32 21Z"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M27.5 35.5C29.9 33.3 34.1 33.3 36.5 35.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M29.8 38.5C31.1 37.4 32.9 37.4 34.2 38.5"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="32" cy="41.2" r="1.3" fill="currentColor" />
    </svg>
  );
}
