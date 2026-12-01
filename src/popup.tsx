import { createRoot } from "react-dom/client"
import { useEffect } from "react"
import { PopupShell } from "./ui/components/app-shell"
import { trackUiPresence } from "./ui/presence"
import "../styles/app.css"

const requestedView = new URLSearchParams(location.search).get("view")
if (requestedView !== "remote" && requestedView !== "console") {
  throw new Error("Invalid popup view")
}
const view = requestedView
const title = view === "remote" ? "Remote control" : "Device console"

function Popup(): React.JSX.Element {
  useEffect(() => {
    const stopPresence = trackUiPresence()
    document.title = title
    void import("./popup-controller").catch((error: unknown) => {
      console.error("Unable to start the Flipper popup", error)
    })
    return stopPresence
  }, [])
  return <PopupShell view={view} />
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing React root")
createRoot(root).render(<Popup />)
