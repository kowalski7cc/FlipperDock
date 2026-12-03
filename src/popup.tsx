import { createRoot } from "react-dom/client"
import { useEffect } from "react"
import { PopupShell } from "./ui/components/app-shell"
import { trackUiPresence } from "./ui/presence"
import { localizeDocument, message } from "./shared/i18n"
import "../styles/app.css"

const requestedView = new URLSearchParams(location.search).get("view")
if (requestedView !== "remote" && requestedView !== "console" && requestedView !== "connect") {
  throw new Error("Invalid popup view")
}
const view = requestedView

function Popup(): React.JSX.Element {
  useEffect(() => {
    const stopPresence = trackUiPresence()
    document.title = message(view === "remote" ? "remoteControlTitle" : view === "console" ? "deviceConsoleTitle" : "connect")
    void import("./popup-controller").catch((error: unknown) => {
      console.error("Unable to start the Flipper popup", error)
    })
    return stopPresence
  }, [])
  return <PopupShell view={view} />
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing React root")
localizeDocument()
createRoot(root).render(<Popup />)
