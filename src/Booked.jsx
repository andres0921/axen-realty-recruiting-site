import { useEffect } from "react";
import LicenseNotice from "./LicenseNotice";

/**
 * Thank-you page for a booking made on calendly.com.
 *
 * Calendly does not tell our site about a booking that happens on calendly.com
 * itself. The event type has to send people back here: edit the event, open
 * Confirmation page, choose "Redirect to an external site", and set
 * https://www.levelupwithaxen.com/booked
 * src/calendly.js then pushes booked_call once for that visit.
 */
export default function BookedPage() {
  useEffect(() => {
    document.title = "You're booked | Level Up with AXEN";
    document.querySelector('meta[name="robots"]')?.setAttribute("content", "noindex, nofollow");
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center px-4 py-4 sm:px-6 lg:px-8">
          <a href="/" className="flex items-center">
            <img src="/axen-logo.png" alt="AXEN Realty" className="h-8 w-auto" />
          </a>
        </div>
      </header>

      <main className="flex flex-1 items-center">
        <div className="mx-auto max-w-2xl px-4 py-20 text-center sm:px-6">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-slate-500">Level Up with AXEN</p>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">You're booked</h1>
          <p className="mt-6 text-lg leading-8 text-slate-600">
            Your call with Andres is booked. Calendly will email you a confirmation with the details. To change the time, use the link in that email.
          </p>
          <a
            href="/"
            className="mt-10 inline-block rounded-full bg-slate-950 px-6 py-3 text-sm font-semibold text-white transition hover:-translate-y-0.5"
          >
            Back to AXEN
          </a>
        </div>
      </main>

      <LicenseNotice />
    </div>
  );
}
