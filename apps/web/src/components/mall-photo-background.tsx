/** The mall's front, behind the sign-in pages. */
export function MallPhotoBackground() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 bg-neutral-800">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/mall/facade.webp" alt="" fetchPriority="high" decoding="async" className="size-full object-cover object-center" />
      <div className="absolute inset-0 bg-black/40" />
    </div>
  );
}
