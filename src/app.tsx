import { createRoot } from "react-dom/client"
import { useEffect } from "react"
import { AppShell } from "./ui/components/app-shell"
import { trackUiPresence } from "./ui/presence"
import { localizeDocument, message } from "./shared/i18n"
import "../styles/app.css"

function App(): React.JSX.Element {
  useEffect(() => {
    const stopPresence = trackUiPresence()
    void import("./app-controller").catch((error: unknown) => {
      console.error("Unable to start FlipperDock", error)
    })
    return stopPresence
  }, [])
  return <AppShell />
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing React root")
localizeDocument()
document.title = message("appTitle")
createRoot(root).render(<App />)
