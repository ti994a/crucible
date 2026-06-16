import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProjectList } from "./components/ProjectList";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 3,
      staleTime: 30_000,
    },
  },
});

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <div className="min-h-screen bg-gray-50">
        <header className="bg-white shadow-sm border-b border-gray-200">
          <div className="max-w-7xl mx-auto px-4 py-4">
            <h1 className="text-xl font-semibold text-gray-900">
              Crucible
            </h1>
          </div>
        </header>
        <main className="max-w-7xl mx-auto px-4 py-6">
          <ProjectList />
        </main>
      </div>
    </QueryClientProvider>
  );
}

export default App;
