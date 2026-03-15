import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ViewErrorBoundaryProps {
  title?: string;
  description?: string;
  onRecover?: () => void;
  recoverLabel?: string;
  children: React.ReactNode;
}

interface ViewErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ViewErrorBoundary extends React.Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  state: ViewErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): ViewErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unknown render error',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[ViewErrorBoundary] View render failed:', error, errorInfo);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex h-full items-center justify-center bg-black px-6">
        <div className="w-full max-w-xl rounded-3xl border border-red-500/20 bg-red-500/5 p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10 text-red-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="mt-5 text-xl font-semibold text-white">
            {this.props.title || 'This view could not be rendered'}
          </h2>
          <p className="mt-2 text-sm leading-6 text-zinc-400">
            {this.props.description ||
              'Something in this screen failed while rendering. The rest of the app is still available.'}
          </p>
          {this.state.errorMessage ? (
            <p className="mt-4 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-left text-xs text-zinc-400">
              {this.state.errorMessage}
            </p>
          ) : null}
          {this.props.onRecover ? (
            <Button
              onClick={this.props.onRecover}
              className="mt-6 h-11 rounded-2xl bg-white px-5 font-semibold text-black hover:bg-zinc-200"
            >
              {this.props.recoverLabel || 'Go Back'}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
}
