import React, { useEffect, useMemo, useState } from 'react';
import { useAuth, db } from '../firebase';
import { collection, doc, getDocs, onSnapshot, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { calculateHQCompanyDue } from '../lib/payouts';
import { Order, UserProfile } from '../types';
import { MapContainer, Marker, Popup, TileLayer } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

type FleetLocation = { driverId: string; driverName?: string; lat?: number; lng?: number; status?: string; speed?: number; lastUpdated?: any };
const fleetIcon = L.divIcon({ className: 'hq-fleet-pin', html: '<div style="background:#f58220;border:3px solid white;border-radius:50%;width:22px;height:22px;box-shadow:0 2px 8px #0006"></div>', iconSize:[22,22], iconAnchor:[11,11] });

export default function HQDriverPortal() {
  const { user, profile } = useAuth();
  const companyId = profile?.hqCompanyId || (user?.email ? user.email.toLowerCase() : '');
  const companyName = profile?.hqCompanyName || 'Fleet HQ';
  const [drivers,setDrivers] = useState<UserProfile[]>([]);
  const [locations,setLocations] = useState<FleetLocation[]>([]);
  const [orders,setOrders] = useState<Order[]>([]);
  const [email,setEmail] = useState('');
  const [accessCode,setAccessCode] = useState('');
  const [name,setName] = useState('');
  const [phone,setPhone] = useState('');
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');

  useEffect(() => {
    if (!companyId) return;
    const unsubUsers = onSnapshot(query(collection(db,'users'),where('hqCompanyId','==',companyId)),s => setDrivers(s.docs.map(d=>({uid:d.id,id:d.id,...d.data()} as UserProfile))));
    const unsubLocations = onSnapshot(collection(db,'driver_locations'),s => setLocations(s.docs.map(d=>({driverId:d.id,...d.data()} as FleetLocation))));
    const unsubOrders = onSnapshot(collection(db,'orders'),s => setOrders(s.docs.map(d=>({id:d.id,...d.data()} as Order))));
    return () => { unsubUsers(); unsubLocations(); unsubOrders(); };
  },[companyId]);

  const companyDrivers = useMemo(()=>drivers.filter(d=>d.role==='driver'),[drivers]);
  const locationById = useMemo(()=>new Map(locations.map(l=>[l.driverId,l])),[locations]);
  const scopedOrders = useMemo(()=>orders.filter(o=>o.hqCompanyId===companyId || companyDrivers.some(d=>(d.uid||d.id)===o.driverId)).filter(o=>{
    const day=(o.deliveredAt || o.createdAt || '').slice(0,10);
    return (!from || day>=from) && (!to || day<=to);
  }),[orders,companyId,companyDrivers,from,to]);
  const balance = useMemo(()=>calculateHQCompanyDue(scopedOrders,companyDrivers,companyId),[scopedOrders,companyDrivers,companyId]);
  const center:[number,number] = useMemo(()=>{
    const valid=locations.find(l=>typeof l.lat==='number' && typeof l.lng==='number');
    return valid ? [valid.lat!,valid.lng!] : [-25.7479,28.2293];
  },[locations]);

  const addDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if(!user || !email.trim() || !accessCode.trim() || !name.trim()) return;
    setSaving(true); setMessage('');
    const cleanEmail=email.trim().toLowerCase();
    try {
      await setDoc(doc(db,'authorized_users',cleanEmail),{
        email:cleanEmail, role:'driver', accessCode:accessCode.trim(), driverPayoutMode:'thursday_erp_csv',
        hqCompanyId:companyId, hqCompanyName
      });
      const existing=await getDocs(query(collection(db,'users'),where('email','==',cleanEmail)));
      await Promise.all(existing.docs.map(d=>updateDoc(d.ref,{
        role:'driver',hqCompanyId:companyId,hqCompanyName,driverPayoutMode:'thursday_erp_csv',
        ...(name.trim()?{firstName:name.trim()}:{}),...(phone.trim()?{phone:phone.trim()}:{})
      })));
      setMessage(existing.empty ? 'Driver access created. They will appear here after their first sign-in.' : 'Driver linked to your fleet successfully.');
      setEmail('');setAccessCode('');setName('');setPhone('');
    } catch(err:any){setMessage(err?.message || 'Could not register driver.');}
    finally{setSaving(false);}
  };

  if(!profile?.hqDriverPortalEnabled || profile?.role!=='driver') return <div className="max-w-xl mx-auto p-8 mt-10 bg-white rounded-2xl shadow"><h1 className="text-xl font-black">HQ portal not enabled</h1><p className="text-sm text-stone-600 mt-2">Ask an administrator to enable the HQ fleet option for this driver account in Team Management.</p></div>;

  return <div className="max-w-7xl mx-auto p-4 md:p-8 space-y-6">
    <header className="bg-stone-950 text-white rounded-3xl p-6 md:p-8"><div className="text-xs uppercase tracking-widest text-orange-300 font-bold">The Crave · Fleet management</div><h1 className="text-3xl font-black mt-2">{companyName} HQ</h1><p className="text-sm text-white/60 mt-1">Manage your drivers, monitor live availability and review delivery earnings.</p></header>
    <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="bg-white rounded-2xl p-5 border"><div className="text-xs uppercase text-stone-500 font-bold">Registered drivers</div><div className="text-3xl font-black mt-2">{companyDrivers.length}</div></div>
      <div className="bg-white rounded-2xl p-5 border"><div className="text-xs uppercase text-stone-500 font-bold">Completed deliveries</div><div className="text-3xl font-black mt-2">{scopedOrders.filter(o=>o.status==='delivered').length}</div></div>
      <div className="bg-white rounded-2xl p-5 border"><div className="text-xs uppercase text-stone-500 font-bold">Company amount due</div><div className="text-3xl font-black mt-2">R{balance.totalDue.toFixed(2)}</div><div className="text-xs text-stone-500 mt-1">Unpaid orders: {balance.unpaidOrdersCount}</div></div>
    </section>
    <section className="bg-white border rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap justify-between gap-3 items-center"><h2 className="font-black text-xl">Live driver locations</h2><span className="text-xs text-stone-500">Blue = online · Grey = offline</span></div>
      <div className="h-[360px] rounded-xl overflow-hidden">
        <MapContainer center={center} zoom={11} scrollWheelZoom style={{height:'100%',width:'100%'}}><TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>{companyDrivers.map(d=>{const loc=locationById.get(d.uid||d.id||'');if(typeof loc?.lat!=='number'||typeof loc?.lng!=='number')return null;return <Marker key={d.uid||d.id} position={[loc.lat,loc.lng]} icon={fleetIcon}><Popup><strong>{d.displayName || d.firstName+' '+d.lastName}</strong><br/>{loc.status==='online'?'Online':'Offline'}<br/>{d.phone || 'No phone number'}</Popup></Marker>})}</MapContainer>
      </div>
    </section>
    <section className="bg-white border rounded-2xl p-5 space-y-4">
      <h2 className="font-black text-xl">Register a driver</h2>
      <form onSubmit={addDriver} className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <input required type="text" placeholder="Driver full name" value={name} onChange={e=>setName(e.target.value)} className="border rounded-xl p-3"/>
        <input required type="email" placeholder="Driver Google email" value={email} onChange={e=>setEmail(e.target.value)} className="border rounded-xl p-3"/>
        <input type="tel" placeholder="Phone number (optional)" value={phone} onChange={e=>setPhone(e.target.value)} className="border rounded-xl p-3"/>
        <input required type="text" placeholder="Six-digit access code" value={accessCode} onChange={e=>setAccessCode(e.target.value)} className="border rounded-xl p-3"/>
        <button disabled={saving} className="bg-stone-950 text-white rounded-xl p-3 font-bold disabled:opacity-50">{saving?'Registering…':'Register driver'}</button>
      </form>
      {message && <p className="text-sm font-semibold text-orange-700">{message}</p>}
      <p className="text-xs text-stone-500">The driver must sign in using the registered Google email. Their normal Driver Portal remains unchanged.</p>
    </section>
    <section className="bg-white border rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-black text-xl">Driver performance & earnings</h2><div className="flex gap-2"><input type="date" value={from} onChange={e=>setFrom(e.target.value)} className="border rounded-lg p-2 text-sm"/><input type="date" value={to} onChange={e=>setTo(e.target.value)} className="border rounded-lg p-2 text-sm"/></div></div>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left border-b text-stone-500"><th className="p-3">Driver</th><th className="p-3">Status</th><th className="p-3">Completed</th><th className="p-3">Unpaid balance</th><th className="p-3">Phone</th></tr></thead><tbody>{companyDrivers.map(d=>{const id=d.uid||d.id||d.email;const loc=locationById.get(id);const due=balance.driverBalances.find(x=>x.driverId===id)?.dueInfo.totalDue||0;return <tr key={id} className="border-b"><td className="p-3 font-bold">{d.displayName || [d.firstName,d.lastName].filter(Boolean).join(' ')}</td><td className="p-3">{loc?.status==='online'?'Online':'Offline'}</td><td className="p-3">{scopedOrders.filter(o=>o.driverId===id&&o.status==='delivered').length}</td><td className="p-3">R{due.toFixed(2)}</td><td className="p-3">{d.phone||'—'}</td></tr>})}</tbody></table></div>
    </section>
    <p className="text-xs text-stone-500">HQ dashboard pilot: order totals are read from the existing delivery records. Driver dispatch acceptance, server-side offer timers and HQ/driver push fan-out are not activated by this screen.</p>
  </div>;
}
