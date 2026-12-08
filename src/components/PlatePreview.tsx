import type { ReactNode } from 'react';

export function PlatePreview() {
  return (
    <figure className="tile overflow-hidden">
      <img
        src="/src/assets/images/fittrack-hero-meal.jpg"
        alt="A home-cooked plate of poha, dal, and curd on a pale blue clinic table"
        width={1600}
        height={900}
        className="w-full h-[280px] lg:h-[420px] object-cover"
      />
    </figure>
  );
}

export function AuthSplit({
  kicker,
  title,
  titleId,
  lede,
  children,
}: {
  kicker: string;
  title: string;
  titleId: string;
  lede: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-[calc(100vh-7.5rem)] grid lg:grid-cols-[minmax(0,420px)_1fr] gap-10 xl:gap-16 items-center">
      <div className="max-w-md">
        <p className="text-sm text-ink-soft">{kicker}</p>
        <h1 id={titleId} className="mt-3 text-[48px] sm:text-[56px] text-ink">
          {title}
        </h1>
        <p className="mt-3 text-[17px] text-ink-soft leading-7">{lede}</p>
        <div className="mt-8">{children}</div>
      </div>
      <div className="hidden lg:block">
        <PlatePreview />
      </div>
    </div>
  );
}
