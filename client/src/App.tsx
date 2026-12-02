import { useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./components/Layout";
import { AuctionDetail } from "./pages/AuctionDetail";
import { AuctionList } from "./pages/AuctionList";
import { CreateRfq } from "./pages/CreateRfq";

function ScrollToTop() {
  const location = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [location.pathname]);
  return null;
}

function NotFound() {
  return (
    <div className="empty-state page-empty">
      <div className="empty-icon">◎</div>
      <h2>Page not found</h2>
      <p>The page you are looking for does not exist.</p>
      <a href="/" className="btn btn-primary">
        Back to auctions
      </a>
    </div>
  );
}

export default function App() {
  return (
    <Layout>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<AuctionList />} />
        <Route path="/rfqs/new" element={<CreateRfq />} />
        <Route path="/rfqs/:id" element={<AuctionDetail />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}
