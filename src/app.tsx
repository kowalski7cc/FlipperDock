import { createRoot } from "react-dom/client"
import { useEffect } from "react"
import { AppShell } from "./ui/components/app-shell"
import "../styles/app.css"

function App(): React.JSX.Element {
  useEffect(() => {
    void import("./app-controller").catch((error: unknown) => {
      console.error("Unable to start FlipperDock", error)
    })
  }, [])
  return <AppShell />
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing React root")
createRoot(root).render(<App />)
