import { useState, FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useIntl } from "react-intl";

interface Props {
  initialError?: string | null;
  onLogin: (password: string) => Promise<void>;
}

export function LoginScreen({ initialError, onLogin }: Props) {
  const intl = useIntl();
  const [value, setValue] = useState("");
  const [error, setError] = useState(initialError ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError(intl.formatMessage({ id: "auth.passwordEmpty" }));
      return;
    }

    setIsSubmitting(true);
    try {
      await onLogin(trimmed);
    } catch (e) {
      setError(e instanceof Error ? e.message : intl.formatMessage({ id: "auth.loginFailed" }));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 font-ui bg-(--color-bg-1) text-(--color-text)">
      <div className="w-full max-w-xs flex flex-col items-center gap-8">
        <div className="w-full rounded-xl border px-8 py-9 flex flex-col gap-6 bg-(--color-bg) border-(--color-border)">
          <div className="flex flex-col gap-1">
            <h1 className="text-base font-bold tracking-wide">
              {intl.formatMessage({ id: "auth.enterPassword" })}
            </h1>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <div className="relative">
              <input
                type={isPasswordVisible ? "text" : "password"}
                placeholder={intl.formatMessage({ id: "auth.passwordPlaceholder" })}
                value={value}
                onChange={e => { setValue(e.target.value); setError(""); }}
                autoFocus
                className="w-full rounded px-3.5 py-2.5 pr-11 text-sm outline-none font-mono
                           bg-(--color-bg)
                           text-(--color-text)
                           border
                           border-(--color-border)
                           focus:border-(--color-border-hi)
                           transition-colors"
              />
              <button
                type="button"
                onClick={() => setIsPasswordVisible((current) => !current)}
                aria-label={intl.formatMessage({ id: isPasswordVisible ? "auth.hidePassword" : "auth.showPassword" })}
                className="absolute right-2 top-1/2 -translate-y-1/2
                           grid h-8 w-8 place-items-center rounded
                           text-(--color-text)
                           hover:text-(--color-bg-1)
                           transition-colors"
              >
                {isPasswordVisible ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {error && (
              <p className="text-xs font-mono text-(--color-danger)">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded py-2.5 text-sm font-bold tracking-wide
                         bg-(--color-bg-3)
                         text-(--color-text-dim)
                         hover:bg-(--color-bg-1)
                         disabled:cursor-not-allowed
                         disabled:opacity-70
                         transition-colors"
            >
              {intl.formatMessage({ id: isSubmitting ? "auth.unlocking" : "auth.unlock" })}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
