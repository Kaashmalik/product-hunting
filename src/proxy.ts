import { NextResponse, type NextRequest } from 'next/server';

/**
 * Fast redirect for signed-out visitors. This only checks that a session
 * cookie exists; the real check (token hash, member active, TOTP) happens in
 * `readSession()` on every page and API route.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.get('pr_session')?.value) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/app/:path*'],
};
