import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <main className="mx-auto max-w-lg py-20 px-6 text-center">
      <h1 className="text-2xl font-bold text-gray-900">Page Not Found</h1>
      <p className="mt-3 text-sm text-gray-600">
        The RescueChain page you requested does not exist.
      </p>
      <Link
        href="/"
        className="mt-6 inline-block rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
      >
        Return to Home
      </Link>
    </main>
  );
}
