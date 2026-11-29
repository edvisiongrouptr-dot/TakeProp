import './styles.css'
import './brand.css'
import type { Metadata } from 'next'
import { siteUrl } from '../lib/site-url'
import SiteMenu from './site-menu'
import AnalyticsTracker from './analytics-tracker'
import { analyticsEnabled } from '../lib/analytics'
export const metadata:Metadata={metadataBase:siteUrl(),title:'TakeProp — Trade Crypto. Prove Your Edge. Get Funded.',description:'Transparent simulated crypto trading evaluations with static risk rules and up to 90% rewards.',applicationName:'TakeProp',icons:{icon:'/icon.png',apple:'/icon.png'},openGraph:{title:'TakeProp — Take the Challenge. Take the Capital. Take the Profit.',description:'Transparent simulated crypto trading evaluations with static risk rules.',siteName:'TakeProp',type:'website',url:'/'}}
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body><SiteMenu/>{children}{analyticsEnabled() && <AnalyticsTracker/>}</body></html>}
