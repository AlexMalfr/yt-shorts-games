import { Canvas, useFrame } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { audio } from './audio';
import { profiles, type Profile } from './useBroadcast';
import type { Room, RoomEvent } from './useRoom';

type Props = { profile: Profile; room: Room; onCanvas?: (canvas: HTMLCanvasElement) => void; onFrame?: () => void };

function Ball({ event, now }: { event: RoomEvent; now: () => number }) {
  const mesh = useRef<THREE.Mesh>(null!);
  useFrame(() => {
    const age = (now() - event.at) / 1000;
    mesh.current.visible = age >= 0 && age < 30;
    // Closed-form motion: every renderer computes the same position at server time.
    const flight = Math.min(age, 1.15);
    const bounce = Math.abs(Math.sin(Math.max(0, age - 1.15) * 3.7)) * 1.8 * Math.exp(-Math.max(0, age - 1.15) * 0.09);
    const y = age < 1.15 ? 4.4 - 6.65 * flight * flight / (1.15 * 1.15) : -2.25 + bounce;
    mesh.current.position.set(event.x + Math.sin(age * 0.6 + event.phase) * 0.22, y, event.z);
    mesh.current.rotation.set(age, age * 0.5, event.phase);
    mesh.current.scale.setScalar(Math.min(1, Math.max(0, 30 - age)));
  });
  return <mesh ref={mesh}><sphereGeometry args={[0.38, 24, 16]} /><meshStandardMaterial color={event.color} roughness={0.25} metalness={0.2} /></mesh>;
}

function Demo({ room, onFrame }: { room: Room; onFrame?: () => void }) {
  const cube = useRef<THREE.Mesh>(null!);
  const played = useRef(new Set<string>());
  const latestDrop = room.events.filter(event => event.type === 'drop').at(-1);
  const latestWin = room.events.filter(event => event.type === 'win').at(-1);
  useFrame(() => {
    onFrame?.();
    const time = room.now();
    const t = room.epoch ? (time - room.epoch) / 1000 : 0;
    const age = latestDrop ? (time - latestDrop.at) / 1000 : Infinity;
    cube.current.position.y = age >= 0 && age < 1.6 ? 1.6 - Math.min(1, age / 0.7) ** 2 * 3.6 + (age > 0.7 ? Math.abs(Math.sin((age - 0.7) * 10)) * Math.exp(-(age - 0.7) * 4) : 0) : 1.6 + Math.sin(t) * 0.25;
    cube.current.rotation.x = t * 0.4;
    cube.current.rotation.y = t * 0.6;
    const winAge = latestWin ? (time - latestWin.at) / 1000 : Infinity;
    cube.current.scale.setScalar(1 + (winAge >= 0 ? Math.max(0, 1 - winAge / 0.8) * 0.4 : 0));
    for (const event of room.events) {
      const eventAge = (time - event.at) / 1000;
      if (eventAge >= 0 && eventAge < 0.25 && !played.current.has(event.id)) {
        played.current.add(event.id);
        audio.scene(event.type === 'win' ? 'win' : 'drop');
      }
      const impactAt = event.type === 'ball' ? 1.15 : event.type === 'drop' ? 0.7 : Infinity;
      if (eventAge >= impactAt && eventAge < impactAt + 0.25 && !played.current.has(`${event.id}-hit`)) {
        played.current.add(`${event.id}-hit`); audio.scene('impact');
      }
    }
    if (played.current.size > 512) played.current = new Set(room.events.flatMap(event => [event.id, `${event.id}-hit`]));
  });
  return <>
    <color attach="background" args={['#10192c']} />
    <ambientLight intensity={1.5} />
    <directionalLight position={[3, 5, 7]} intensity={3} />
    <pointLight position={[-3, 0, 4]} color="#8a8aff" intensity={20} />
    <mesh ref={cube} position={[0, 1.6, 0]}><boxGeometry args={[1.4, 1.4, 1.4]} /><meshStandardMaterial color="#b8efcf" roughness={0.3} metalness={0.25} /></mesh>
    <mesh position={[0, -3.2, 0]}><cylinderGeometry args={[2.8, 2.8, 0.3, 48]} /><meshStandardMaterial color="#48516f" /></mesh>
    <gridHelper position={[0, -3, 0]} args={[5, 10, '#a2b7cb', '#52627b']} />
    {room.events.filter(event => event.type === 'ball').map(event => <Ball key={event.id} event={event} now={room.now} />)}
  </>;
}

export default function Scene({ profile, room, onCanvas, onFrame }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const p = profiles[profile];
  useEffect(() => {
    const observer = new ResizeObserver(entries => setScale(entries[0].contentRect.width / p.width));
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, [p.width]);
  return <div className="canvas-host" ref={host}>
    <div style={{ width: p.width, height: p.height, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
      <Canvas key={profile} resize={{ offsetSize: true }} dpr={1} orthographic camera={{ position: [0, 3, 15], zoom: p.width / 9, near: 0.1, far: 100 }} gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true }} onCreated={({ gl }) => onCanvas?.(gl.domElement)}><Demo room={room} onFrame={onFrame} /></Canvas>
    </div>
  </div>;
}
