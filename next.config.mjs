import { withContentlayer } from "next-contentlayer";

/** @type {import('next').NextConfig} */
const nextConfig = {
	reactStrictMode: true,
	poweredByHeader: false,
	async redirects() {
		// Le site tient en une page : les adresses des anciennes versions y mènent.
		// Redirections temporaires, pour pouvoir revenir à une version à plusieurs pages.
		return [
			{ source: "/:base(projets|projects)", destination: "/#accueil", permanent: false },
			{ source: "/:base(projets|projects)/:slug", destination: "/#projet-:slug", permanent: false },
			{ source: "/contact", destination: "/#contact", permanent: false },
		];
	},
	async headers() {
		return ["/clips/:path*", "/3d/:path*"].map((source) => ({
			source,
			headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
		}));
	},
};

export default withContentlayer(nextConfig);
