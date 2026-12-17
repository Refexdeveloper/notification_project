import { BrowserRouter } from "react-router-dom";
import { AppRoutes } from "./router";
import { I18nextProvider } from "react-i18next";
import i18n from "./i18n";
import { AuthProvider } from "@/hooks/AuthContext";
import { ToastProvider } from "@/components/ui/Toast";
import RequireAuth from "@/components/routing/RequireAuth";

function App() {
  return (
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter basename={__BASE_PATH__}>
            <RequireAuth>
              <AppRoutes />
            </RequireAuth>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </I18nextProvider>
  );
}

export default App;
