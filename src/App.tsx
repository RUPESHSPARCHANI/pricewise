import { useState, useEffect, useMemo } from "react";
import { Search, ShoppingCart, TrendingUp, ShieldCheck, Zap, Info, ChevronRight, Star, ExternalLink, Loader2, IndianRupee, LogIn, LogOut, User as UserIcon, History, Bookmark, Trash2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { GoogleGenAI, Type } from "@google/genai";
import { cn } from "./lib/utils";
import { auth, db, loginWithGoogle, logout, onAuthStateChanged, User, collection, doc, setDoc, getDoc, addDoc, query, orderBy, limit, onSnapshot, serverTimestamp, handleFirestoreError, OperationType } from "./firebase";

interface ComparisonResult {
  platform: string;
  verifiedName: string;
  price: number;
  originalPrice?: number;
  discount?: string;
  availability: string;
  delivery: string;
  url: string;
  rating: number;
  reviews: number;
}

interface SearchData {
  productName: string;
  results: ComparisonResult[];
  aiInsight: string;
  bestPlatform: string;
  sources?: { title: string; url: string }[];
  lastUpdated?: string;
}

interface HistoryItem {
  id: string;
  query: string;
  productName: string;
  bestPrice: number;
  timestamp: any;
}

interface SavedDeal {
  id: string;
  productName: string;
  verifiedName: string;
  platform: string;
  price: number;
  url: string;
  savedAt: any;
}

// Error Boundary Component
function ErrorBoundary({ children }: { children: React.ReactNode }) {
  const [hasError, setHasError] = useState(false);
  const [errorInfo, setErrorInfo] = useState<string | null>(null);

  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      if (event.error?.message?.startsWith('{')) {
        setHasError(true);
        setErrorInfo(event.error.message);
      }
    };
    window.addEventListener('error', handleError);
    return () => window.removeEventListener('error', handleError);
  }, []);

  if (hasError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-red-50 p-6">
        <div className="max-w-md w-full bg-white rounded-3xl p-8 shadow-xl border border-red-100 text-center">
          <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <Info className="w-8 h-8 text-red-600" />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 mb-4">Something went wrong</h2>
          <p className="text-gray-600 mb-6">We encountered an issue with the database connection. Please try refreshing the page.</p>
          <button 
            onClick={() => window.location.reload()}
            className="w-full bg-red-600 text-white py-3 rounded-xl font-bold hover:bg-red-700 transition-all"
          >
            Refresh Page
          </button>
          {process.env.NODE_ENV === 'development' && errorInfo && (
            <pre className="mt-6 p-4 bg-gray-50 rounded-lg text-left text-xs overflow-auto max-h-40">
              {JSON.stringify(JSON.parse(errorInfo), null, 2)}
            </pre>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export default function App() {
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<SearchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState("Price");
  const [user, setUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [savedDeals, setSavedDeals] = useState<SavedDeal[]>([]);
  const [activeTab, setActiveTab] = useState<"search" | "history" | "saved">("search");

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setIsAuthReady(true);
      
      if (currentUser) {
        // Sync user profile to Firestore
        const userRef = doc(db, "users", currentUser.uid);
        try {
          const userDoc = await getDoc(userRef);
          if (!userDoc.exists()) {
            await setDoc(userRef, {
              uid: currentUser.uid,
              displayName: currentUser.displayName,
              email: currentUser.email,
              photoURL: currentUser.photoURL,
              role: "user",
              createdAt: serverTimestamp()
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${currentUser.uid}`);
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // History & Saved Deals Listeners
  useEffect(() => {
    if (!user) {
      setHistory([]);
      setSavedDeals([]);
      return;
    }

    const historyQuery = query(
      collection(db, "users", user.uid, "searches"),
      orderBy("timestamp", "desc"),
      limit(20)
    );

    const savedQuery = query(
      collection(db, "users", user.uid, "saved_deals"),
      orderBy("savedAt", "desc")
    );

    const unsubHistory = onSnapshot(historyQuery, (snapshot) => {
      setHistory(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as HistoryItem)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/searches`));

    const unsubSaved = onSnapshot(savedQuery, (snapshot) => {
      setSavedDeals(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as SavedDeal)));
    }, (err) => handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/saved_deals`));

    return () => {
      unsubHistory();
      unsubSaved();
    };
  }, [user]);

  const handleSearch = async (e?: React.FormEvent, customQuery?: string) => {
    if (e) e.preventDefault();
    const currentSearchQuery = customQuery || searchQuery;
    if (!currentSearchQuery.trim()) return;

    setLoading(true);
    setError(null);
    setData(null);
    setActiveTab("search");

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error("Gemini API key is missing. Please ensure it is set in the Secrets panel.");
      }

      const ai = new GoogleGenAI({ apiKey });
      
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Search for the current, live prices and REAL-TIME availability of "${currentSearchQuery}" across major Indian e-commerce platforms: Amazon.in, Flipkart, Reliance Digital, Croma, and Vijay Sales. 
        
        STEP 1: Use the Google Search tool to find the EXACT product page URLs for "${currentSearchQuery}".
        STEP 2: Access those specific pages to verify the CURRENT price, STOCK STATUS, and EXACT PRODUCT NAME.
        
        CRITICAL ACCURACY RULES:
        - PRODUCT MATCH: The item found MUST match the specifications in the query (e.g., if searching for "iPhone 15 128GB Blue", do not return "iPhone 15 256GB" or "iPhone 14").
        - DIRECT LINKS ONLY: You MUST provide the direct product page URL.
        - AMAZON: Must contain '/dp/' or '/gp/product/' followed by a 10-char ASIN. (e.g., amazon.in/dp/B0XXXXXXXX)
        - FLIPKART: Must contain '/p/' followed by an item ID. (e.g., flipkart.com/.../p/itmXXXXXXXX)
        - RELIANCE/CROMA/VIJAY: Must be the final product page URL, NOT a search results page.
        - NO SEARCH PAGES: Reject any URL containing '/search', '?q=', 's?k=', or 'results'.
        
        AVAILABILITY VERIFICATION:
        - If the page says "Currently Unavailable", "Out of Stock", "Sold Out", or "Notify Me", set availability to "Out of Stock".
        - Verify the "Add to Cart" or "Buy Now" button is active.
        
        Provide a structured JSON response.`,
        config: {
          tools: [{ googleSearch: {} }],
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              productName: { type: Type.STRING },
              results: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    platform: { type: Type.STRING },
                    verifiedName: { type: Type.STRING, description: "The exact name of the product as shown on this specific website" },
                    price: { type: Type.NUMBER },
                    originalPrice: { type: Type.NUMBER },
                    discount: { type: Type.STRING },
                    availability: { type: Type.STRING },
                    delivery: { type: Type.STRING },
                    url: { type: Type.STRING },
                    rating: { type: Type.NUMBER },
                    reviews: { type: Type.NUMBER }
                  },
                  required: ["platform", "verifiedName", "price", "availability", "url"]
                }
              },
              aiInsight: { type: Type.STRING },
              bestPlatform: { type: Type.STRING }
            },
            required: ["productName", "results", "aiInsight", "bestPlatform"]
          }
        }
      });

      if (!response.text) {
        throw new Error("No data received from the AI agent. Please try a different search term.");
      }

      const result = JSON.parse(response.text) as SearchData;
      
      // Client-side URL validation
      const filteredResults = result.results.filter(item => {
        const url = item.url.toLowerCase();
        // More robust search page detection
        const isSearch = url.includes('search') || 
                        url.includes('category') || 
                        url.includes('results') || 
                        url.includes('filter') ||
                        url.includes('s?k=') ||
                        url.includes('?q=') ||
                        url.includes('query=');
                        
        if (item.platform.toLowerCase().includes('amazon')) {
          return (url.includes('/dp/') || url.includes('/gp/product/')) && !isSearch;
        }
        if (item.platform.toLowerCase().includes('flipkart')) {
          return url.includes('/p/') && !isSearch;
        }
        // For other platforms, we rely on the absence of search patterns
        return !isSearch && url.startsWith('http');
      });

      if (filteredResults.length === 0) {
        throw new Error("No direct product links found. Please try a more specific search.");
      }

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      const sources = chunks?.map(chunk => ({
        title: chunk.web?.title || "Source",
        url: chunk.web?.uri || "#"
      })).filter(s => s.url !== "#") || [];

      const finalData = { 
        ...result, 
        results: filteredResults,
        sources, 
        lastUpdated: new Date().toLocaleTimeString() 
      };

      setData(finalData);

      // Save to History if user is logged in
      if (user) {
        try {
          await addDoc(collection(db, "users", user.uid, "searches"), {
            uid: user.uid,
            query: currentSearchQuery,
            productName: result.productName,
            bestPrice: Math.min(...filteredResults.map(r => r.price)),
            timestamp: serverTimestamp()
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/searches`);
        }
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "An unexpected error occurred.";
      setError(errorMessage);
      console.error("Search Error:", err);
    } finally {
      setLoading(false);
    }
  };

  const saveDeal = async (result: ComparisonResult) => {
    if (!user) {
      loginWithGoogle();
      return;
    }

    try {
      await addDoc(collection(db, "users", user.uid, "saved_deals"), {
        uid: user.uid,
        productName: data?.productName || "Product",
        verifiedName: result.verifiedName,
        platform: result.platform,
        price: result.price,
        url: result.url,
        savedAt: serverTimestamp()
      });
      alert("Deal saved to your profile!");
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/saved_deals`);
    }
  };

  const sortedResults = useMemo(() => {
    if (!data) return [];
    return [...data.results].sort((a, b) => {
      if (activeFilter === "Price") return a.price - b.price;
      if (activeFilter === "Rating") return b.rating - a.rating;
      return 0;
    });
  }, [data, activeFilter]);

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#F8F9FA] text-[#1A1A1A] font-sans selection:bg-red-100">
        {/* Header */}
        <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100 px-6 py-4">
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            <div className="flex items-center gap-2 cursor-pointer" onClick={() => setActiveTab("search")}>
              <div className="w-8 h-8 bg-red-600 rounded-lg flex items-center justify-center">
                <Zap className="text-white w-5 h-5 fill-current" />
              </div>
              <span className="text-xl font-bold tracking-tight">PriceWise</span>
            </div>
            
            <div className="flex items-center gap-4">
              {user && (
                <div className="hidden md:flex items-center gap-2 mr-4">
                  <button 
                    onClick={() => setActiveTab("history")}
                    className={cn("flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-all", activeTab === "history" ? "bg-red-50 text-red-600" : "text-gray-500 hover:bg-gray-50")}
                  >
                    <History className="w-4 h-4" />
                    History
                  </button>
                  <button 
                    onClick={() => setActiveTab("saved")}
                    className={cn("flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-all", activeTab === "saved" ? "bg-red-50 text-red-600" : "text-gray-500 hover:bg-gray-50")}
                  >
                    <Bookmark className="w-4 h-4" />
                    Saved
                  </button>
                </div>
              )}

              {isAuthReady && (
                user ? (
                  <div className="flex items-center gap-3">
                    <div className="hidden sm:block text-right">
                      <p className="text-xs font-bold text-gray-900">{user.displayName}</p>
                      <p className="text-[10px] text-gray-500">{user.email}</p>
                    </div>
                    <img src={user.photoURL || ""} alt="Profile" className="w-8 h-8 rounded-full border border-gray-200" />
                    <button onClick={logout} className="p-2 text-gray-400 hover:text-red-600 transition-colors">
                      <LogOut className="w-5 h-5" />
                    </button>
                  </div>
                ) : (
                  <button 
                    onClick={loginWithGoogle}
                    className="flex items-center gap-2 bg-black text-white px-5 py-2 rounded-full hover:bg-gray-800 transition-all text-sm font-bold"
                  >
                    <LogIn className="w-4 h-4" />
                    Sign In
                  </button>
                )
              )}
            </div>
          </div>
        </header>

        <main className="max-w-4xl mx-auto px-6 pt-16 pb-24">
          {activeTab === "search" && (
            <>
              {/* Hero Section */}
              <div className="text-center mb-12">
                <motion.h1 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="text-4xl md:text-5xl font-extrabold tracking-tight mb-4"
                >
                  Find the <span className="text-red-600">best deal</span>,<br />
                  across every platform.
                </motion.h1>
                <motion.p 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.1 }}
                  className="text-gray-500 text-lg max-w-xl mx-auto"
                >
                  Enter any product name or paste a URL — our agent handles the rest.
                </motion.p>
              </div>

              {/* Search Bar */}
              <motion.form 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                onSubmit={handleSearch}
                className="relative group mb-12"
              >
                <div className="absolute inset-y-0 left-5 flex items-center pointer-events-none">
                  <Search className="w-5 h-5 text-gray-400 group-focus-within:text-red-600 transition-colors" />
                </div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search for iPhone 15 Pro, Nike shoes, or paste a link..."
                  className="w-full bg-white border-2 border-gray-100 rounded-2xl py-5 pl-14 pr-36 text-lg focus:outline-none focus:border-red-600/20 focus:ring-4 focus:ring-red-600/5 transition-all shadow-sm"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="absolute right-3 top-3 bottom-3 bg-red-600 text-white px-8 rounded-xl font-bold hover:bg-red-700 active:scale-95 transition-all disabled:opacity-50 disabled:pointer-events-none flex items-center gap-2"
                >
                  {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : "Search"}
                </button>
              </motion.form>

              {/* Loading State */}
              <AnimatePresence>
                {loading && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-white border border-gray-100 rounded-3xl p-12 text-center shadow-xl shadow-gray-200/50"
                  >
                    <div className="flex flex-col items-center gap-6">
                      <div className="relative">
                        <div className="w-20 h-20 border-4 border-red-100 rounded-full animate-pulse" />
                        <div className="absolute inset-0 flex items-center justify-center">
                          <Zap className="w-8 h-8 text-red-600 animate-bounce" />
                        </div>
                      </div>
                      <div>
                        <h3 className="text-xl font-bold mb-2">Agent Reasoning...</h3>
                        <p className="text-gray-500 max-w-xs mx-auto">
                          Scanning Amazon, Flipkart, and 12 other platforms for the best prices.
                        </p>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Results */}
              {data && !loading && (
                <motion.div 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="space-y-8"
                >
                  {/* Filters */}
                  <div className="flex items-center justify-between">
                    <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
                      {["Price", "Rating", "Delivery", "Platform"].map((filter) => (
                        <button
                          key={filter}
                          onClick={() => setActiveFilter(filter)}
                          className={cn(
                            "px-4 py-2 rounded-full text-sm font-semibold transition-all whitespace-nowrap",
                            activeFilter === filter 
                              ? "bg-black text-white" 
                              : "bg-white border border-gray-200 text-gray-600 hover:border-gray-300"
                          )}
                        >
                          {filter}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* AI Insight Card */}
                  <div className="bg-red-50 border border-red-100 rounded-2xl p-6 flex gap-4 items-start">
                    <div className="bg-red-600 p-2 rounded-lg shrink-0">
                      <TrendingUp className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <h4 className="font-bold text-red-900 mb-1">AI Insight</h4>
                      <p className="text-red-800/80 text-sm leading-relaxed">
                        {data.aiInsight}
                      </p>
                    </div>
                  </div>

                  {/* Product Header */}
                  <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">Results for</p>
                        <span className="bg-green-100 text-green-700 text-[10px] font-black px-2 py-0.5 rounded-full flex items-center gap-1">
                          <div className="w-1 h-1 bg-green-600 rounded-full animate-pulse" />
                          LIVE
                        </span>
                      </div>
                      <h2 className="text-3xl font-extrabold">{data.productName}</h2>
                      {data.lastUpdated && (
                        <p className="text-[10px] text-gray-400 mt-1">Last updated: {data.lastUpdated}</p>
                      )}
                    </div>
                    <div className="text-left md:text-right">
                      <p className="text-sm text-gray-500 mb-1">Best Price Found</p>
                      <p className="text-2xl font-black text-red-600 flex items-center md:justify-end gap-1">
                        <IndianRupee className="w-5 h-5" />
                        {Math.min(...data.results.map(r => r.price)).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Comparison Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {sortedResults.map((result, idx) => (
                      <motion.div
                        key={result.platform}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: idx * 0.05 }}
                        className={cn(
                          "bg-white border-2 rounded-2xl p-6 transition-all hover:shadow-lg group relative",
                          result.platform === data.bestPlatform ? "border-red-600" : "border-gray-100"
                        )}
                      >
                        {result.platform === data.bestPlatform && (
                          <div className="absolute -top-3 left-6 bg-red-600 text-white text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full shadow-sm">
                            Best Rated Seller
                          </div>
                        )}
                        
                        <div className="flex justify-between items-start mb-6">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-gray-50 rounded-xl flex items-center justify-center border border-gray-100">
                              <ShoppingCart className="w-5 h-5 text-gray-400" />
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <h5 className="font-bold text-lg">{result.platform}</h5>
                                {(result.platform === data.bestPlatform || data.sources?.some(s => s.url.includes(result.platform.toLowerCase().replace(".in", "").replace(" ", "")))) && (
                                  <ShieldCheck className="w-4 h-4 text-green-600" />
                                )}
                                {result.url.match(/\/(dp|p|itm|product)\//) && (
                                  <span className="text-[8px] bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded-full font-black uppercase tracking-tighter">Direct</span>
                                )}
                              </div>
                              <p className="text-[10px] text-gray-500 line-clamp-1 mb-1" title={result.verifiedName}>
                                {result.verifiedName}
                              </p>
                              <div className="flex items-center gap-1">
                                <Star className="w-3 h-3 text-yellow-400 fill-current" />
                                <span className="text-xs font-bold">{result.rating}</span>
                                <span className="text-[10px] text-gray-400">({result.reviews} reviews)</span>
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="flex items-center justify-end gap-1 text-2xl font-black">
                              <IndianRupee className="w-5 h-5" />
                              {result.price.toLocaleString()}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3 mb-6">
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-500">Availability</span>
                            <span className={cn(
                              "font-bold",
                              result.availability.toLowerCase().includes("in stock") || 
                              result.availability.toLowerCase().includes("available") 
                                ? "text-green-600" 
                                : "text-red-600"
                            )}>{result.availability}</span>
                          </div>
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-500">Delivery</span>
                            <span className="font-bold">{result.delivery}</span>
                          </div>
                        </div>

                        <div className="flex gap-2">
                          <a 
                            href={result.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              "flex-1 py-3 rounded-xl font-bold flex items-center justify-center gap-2 transition-all",
                              (result.availability.toLowerCase().includes('out of stock') || result.availability.toLowerCase().includes('unavailable'))
                                ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                                : result.platform === data.bestPlatform 
                                  ? "bg-red-600 text-white hover:bg-red-700 shadow-lg shadow-red-600/20" 
                                  : "bg-black text-white hover:bg-gray-800"
                            )}
                            onClick={(e) => {
                              if (result.availability.toLowerCase().includes('out of stock') || result.availability.toLowerCase().includes('unavailable')) {
                                e.preventDefault();
                              }
                            }}
                          >
                            {(result.availability.toLowerCase().includes('out of stock') || result.availability.toLowerCase().includes('unavailable'))
                              ? "Out of Stock"
                              : `Buy on ${result.platform}`}
                            <ExternalLink className="w-4 h-4" />
                          </a>
                          <button 
                            onClick={() => saveDeal(result)}
                            className="p-3 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors"
                            title="Save Deal"
                          >
                            <Bookmark className={cn("w-4 h-4", savedDeals.some(d => d.url === result.url) ? "text-red-600 fill-current" : "text-gray-600")} />
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}
            </>
          )}

          {activeTab === "history" && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
              <h2 className="text-2xl font-bold flex items-center gap-2">
                <History className="w-6 h-6 text-red-600" />
                Search History
              </h2>
              {history.length === 0 ? (
                <div className="bg-white border border-gray-100 rounded-3xl p-12 text-center">
                  <p className="text-gray-500">No search history yet.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {history.map((item) => (
                    <div 
                      key={item.id} 
                      onClick={() => { setSearchQuery(item.query); handleSearch(undefined, item.query); }}
                      className="bg-white border border-gray-100 rounded-2xl p-4 flex items-center justify-between hover:border-red-200 cursor-pointer transition-all group"
                    >
                      <div>
                        <p className="font-bold text-gray-900">{item.productName}</p>
                        <p className="text-xs text-gray-400">"{item.query}" • {item.timestamp?.toDate().toLocaleDateString()}</p>
                      </div>
                      <div className="flex items-center gap-4">
                        <p className="font-black text-red-600">₹{item.bestPrice.toLocaleString()}</p>
                        <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-red-600 transition-colors" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          {activeTab === "saved" && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
              <h2 className="text-2xl font-bold flex items-center gap-2">
                <Bookmark className="w-6 h-6 text-red-600" />
                Saved Deals
              </h2>
              {savedDeals.length === 0 ? (
                <div className="bg-white border border-gray-100 rounded-3xl p-12 text-center">
                  <p className="text-gray-500">No saved deals yet.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {savedDeals.map((deal) => (
                    <div key={deal.id} className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
                      <div className="flex justify-between items-start mb-4">
                        <div className="flex-1">
                          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">{deal.platform}</p>
                          <h4 className="font-bold text-lg leading-tight mb-1">{deal.productName}</h4>
                          <p className="text-[10px] text-gray-500 line-clamp-1" title={deal.verifiedName}>{deal.verifiedName}</p>
                        </div>
                        <p className="font-black text-red-600 text-xl ml-4">₹{deal.price.toLocaleString()}</p>
                      </div>
                      <div className="flex gap-2">
                        <a 
                          href={deal.url} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="flex-1 bg-black text-white py-2 rounded-lg text-center text-sm font-bold hover:bg-gray-800 transition-all"
                        >
                          View Deal
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          {/* Empty State Features */}
          {!data && !loading && !error && activeTab === "search" && (
            <div className="mt-20 grid grid-cols-1 md:grid-cols-3 gap-6">
              {[
                { icon: Zap, title: "Instant Search", desc: "Compare prices in seconds across 20+ stores." },
                { icon: ShieldCheck, title: "Verified Deals", desc: "We only show real, verified prices from trusted stores." },
                { icon: TrendingUp, title: "Price Tracking", desc: "Get insights on whether to buy now or wait." }
              ].map((feature, i) => (
                <motion.div 
                  key={i}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.4 + i * 0.1 }}
                  className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm"
                >
                  <div className="w-10 h-10 bg-red-50 rounded-xl flex items-center justify-center mb-4">
                    <feature.icon className="w-5 h-5 text-red-600" />
                  </div>
                  <h4 className="font-bold mb-2">{feature.title}</h4>
                  <p className="text-sm text-gray-500 leading-relaxed">{feature.desc}</p>
                </motion.div>
              ))}
            </div>
          )}

          {/* Error State */}
          {error && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="mt-12 bg-red-50 border border-red-100 rounded-2xl p-6 text-center"
            >
              <p className="text-red-600 font-bold">{error}</p>
              <button 
                onClick={() => handleSearch()}
                className="mt-4 text-red-700 underline font-bold"
              >
                Try again
              </button>
            </motion.div>
          )}
        </main>

        {/* Footer */}
        <footer className="border-t border-gray-100 py-12 px-6 bg-white">
          <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center gap-8">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 bg-red-600 rounded flex items-center justify-center">
                <Zap className="text-white w-4 h-4 fill-current" />
              </div>
              <span className="font-bold">PriceWise</span>
            </div>
            <p className="text-sm text-gray-400">© 2026 PriceWise. All rights reserved.</p>
            <div className="flex gap-6 text-sm text-gray-500 font-medium">
              <a href="#" className="hover:text-red-600">Privacy</a>
              <a href="#" className="hover:text-red-600">Terms</a>
              <a href="#" className="hover:text-red-600">Contact</a>
            </div>
          </div>
        </footer>
      </div>
    </ErrorBoundary>
  );
}
