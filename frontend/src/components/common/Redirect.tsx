import { useNavigate } from "@solidjs/router";
import { onSettled } from "solid-js";

/** Navigates (replacing history) as soon as it renders. */
export function Redirect(props: { to: string }) {
  const navigate = useNavigate();
  onSettled(() => {
    navigate(props.to, { replace: true });
  });
  return null;
}
