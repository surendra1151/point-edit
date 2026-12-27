import { t } from "./t";

export function Basket() {
  return (
    <section id="basket" style={{ padding: 40, width: 480 }}>
      <h1>{t("title")}</h1>
      <p>{t("count", { count: 3 })}</p>
      <button type="button">{t("pay")}</button>
      <footer>{t("pay")}</footer>
      <small>{new Date(0).getUTCFullYear()} words</small>
    </section>
  );
}
