import { withContentlayer } from "next-contentlayer";

/** @type {import('next').NextConfig} */
const nextConfig = {
	reactStrictMode: true,
	poweredByHeader: false,
	async redirects() {
		// Le site tient en une page : les adresses des anciennes versions y mènent.
		// Redirections définitives, pour que les moteurs de recherche oublient ces adresses.
		return [
			{ source: "/:base(projets|projects)", destination: "/#accueil", permanent: true },
			{ source: "/:base(projets|projects)/:slug", destination: "/#projet-:slug", permanent: true },
			{ source: "/contact", destination: "/#contact", permanent: true },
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
