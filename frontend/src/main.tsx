import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { IntlProvider } from "react-intl";
import App from "./App";
import "./index.css";
import "./theme.scss";
import { getInitialLocale, getMessages, handleIntlError, setIntlLocale } from "./i18n/messages";

function Root() {
  const [locale, setLocale] = useState(getInitialLocale);

  function handleLocaleChange(nextLocale: string) {
    setIntlLocale(nextLocale);
    setLocale(nextLocale);
  }

  return (
    <IntlProvider locale={locale} messages={getMessages(locale)} onError={handleIntlError}>
      <App locale={locale} onLocaleChange={handleLocaleChange} />
    </IntlProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
