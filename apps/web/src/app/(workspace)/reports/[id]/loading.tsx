export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-300 px-6 py-8">
      <div
        role="status"
        aria-label="Loading report"
        className="flex flex-col gap-6"
      >
        <div className="bg-muted h-11 w-72 animate-pulse rounded-xl" />
        <div className="bg-muted h-72 animate-pulse rounded-3xl" />
        <div className="bg-muted h-60 animate-pulse rounded-2xl" />
      </div>
    </main>
  );
}
