import Image from "next/image";
import Link from "next/link";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { confirmPasswordReset } from "@/lib/auth/password-reset";

/**
 * WHERE A RESET EMAIL LANDS (user 2026-11-18, see `lib/auth/password-reset.ts`).
 *
 * A Continue button, not a sign-in on open: mail scanners (Gmail, Outlook Safe Links)
 * fetch every link in a message, and a one-time code spent on GET would be gone before
 * the person tapped it. Pressing the button posts the code, which signs them in and
 * opens Set Password.
 *
 * Under `/auth`, which the proxy leaves open to a signed-out visitor.
 */
export default async function ConfirmResetPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; next?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const failed = sp.error === "expired" || sp.error === "missing" || !sp.token_hash;

  return (
    <div className="flex flex-1 items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm">
        <h1 className="mb-6">
          <Image src="/brand/raagam-wordmark.png" alt="Raagam Exports" width={431} height={184} priority className="mx-auto h-14 w-auto" />
        </h1>
        <Card>
          <CardBody className="space-y-4">
            {failed ? (
              <>
                <div>
                  <h2 className="text-base font-semibold text-foreground">This link no longer works</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    A reset link works once and expires after an hour. Ask for a new one and use the latest email.
                  </p>
                </div>
                <Link href="/forgot-password" className={buttonClasses({ size: "lg", className: "w-full" })}>
                  Send a new link
                </Link>
              </>
            ) : (
              <form action={confirmPasswordReset} className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-foreground">Reset your password</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Continue to choose a new password for your Raagam ERP login.</p>
                </div>
                <input type="hidden" name="token_hash" value={sp.token_hash} />
                <input type="hidden" name="next" value={sp.next ?? ""} />
                <Button type="submit" size="lg" className="w-full">
                  Continue
                </Button>
              </form>
            )}
            <p className="text-center text-xs text-muted-foreground">
              <Link href="/login" className="text-primary hover:underline">
                Back to sign in
              </Link>
            </p>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
