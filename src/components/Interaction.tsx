import { useEffect, useRef, useCallback } from 'react';
import { useFrame } from '@react-three/fiber';
import { Platform } from 'react-native';
import { useGameStore, BlockType } from '../store';
import { woodEngine } from '../utils/woodEngine';
import { getTerrainHeight, getBaseTerrainHeight, getRiverCenter, RIVER_WIDTH, CHUNK_SIZE, generateTreesForChunk } from '../utils/terrain';
import { canGatherMud, gatherMud } from '../utils/mudEngine';
import * as THREE from 'three';
import { soundEngine } from '../utils/SoundEngine';
import { coastalDriftwoodPositions } from './CoastalProps';

const INTERACTION_DISTANCE = 3;

export const ACTION_DEBOUNCE_MS = 150;
export const ACTION_HOLD_DELAY_MS = 280;
export const ACTION_REPEAT_INTERVAL_MS = 200;

export type ActionKey = 'action1' | 'action2' | 'action3';

export interface ActionRepeatTracker {
  lastFireTime: Record<ActionKey, number>;
  holdStartTime: Record<ActionKey, number>;
  prevPressed: Record<ActionKey, boolean>;
}

export function createActionRepeatTracker(): ActionRepeatTracker {
  return {
    lastFireTime: { action1: -Infinity, action2: -Infinity, action3: -Infinity },
    holdStartTime: { action1: 0, action2: 0, action3: 0 },
    prevPressed: { action1: false, action2: false, action3: false },
  };
}

export interface FiredAction {
  action: ActionKey;
  code: 'KeyE' | 'KeyF' | 'KeyG';
  isRepeat: boolean;
}

const ACTION_CODE_MAP: Record<ActionKey, 'KeyE' | 'KeyF' | 'KeyG'> = {
  action1: 'KeyE',
  action2: 'KeyF',
  action3: 'KeyG',
};

/**
 * Evaluates virtual action buttons for a single frame.
 * - Fires immediately on rising edge (debounced by ACTION_DEBOUNCE_MS).
 * - While held past ACTION_HOLD_DELAY_MS, repeats every ACTION_REPEAT_INTERVAL_MS.
 * - Evaluates each button independently so concurrent presses never block one another.
 */
export function stepVirtualActionButtons(
  buttons: Record<ActionKey, boolean>,
  now: number,
  tracker: ActionRepeatTracker
): FiredAction[] {
  const fired: FiredAction[] = [];

  for (const action of ['action1', 'action2', 'action3'] as const) {
    const pressed = buttons[action];
    const wasPressed = tracker.prevPressed[action];

    if (pressed && !wasPressed) {
      tracker.holdStartTime[action] = now;
      if (now - tracker.lastFireTime[action] > ACTION_DEBOUNCE_MS) {
        fired.push({ action, code: ACTION_CODE_MAP[action], isRepeat: false });
        tracker.lastFireTime[action] = now;
      }
    } else if (pressed && wasPressed) {
      const heldDuration = now - tracker.holdStartTime[action];
      if (
        heldDuration >= ACTION_HOLD_DELAY_MS &&
        now - tracker.lastFireTime[action] >= ACTION_REPEAT_INTERVAL_MS
      ) {
        fired.push({ action, code: ACTION_CODE_MAP[action], isRepeat: true });
        tracker.lastFireTime[action] = now;
      }
    } else if (!pressed && wasPressed) {
      tracker.holdStartTime[action] = 0;
    }

    tracker.prevPressed[action] = pressed;
  }

  return fired;
}

export function Interaction() {
  const handleAction = useCallback((code: string, isRepeat = false) => {
    soundEngine.init();
    const state = useGameStore.getState();
    const playerVec = new THREE.Vector3(...state.playerPosition);

    if (code === 'KeyE') {
      let collected = false;
      const chunkX = Math.floor(playerVec.x / CHUNK_SIZE);
      const chunkZ = Math.floor(playerVec.z / CHUNK_SIZE);

      // Only pick up or drop draggable logs on discrete presses so holding Hammer
      // to chop trees or dig mud never accidentally drops a log you just grabbed.
      if (isRepeat) {
        if (state.draggableLogs.some(l => l.isDragged)) return;
      } else {
        const draggedLog = state.draggableLogs.find(l => l.isDragged);
        if (draggedLog) {
            state.toggleDragLog(draggedLog.id, false);
            soundEngine.playFall();
            
            const checkPoints = [
              [draggedLog.position[0], draggedLog.position[2]],
              [draggedLog.position[0] + Math.sin(draggedLog.rotation[1]) * 4, draggedLog.position[2] + Math.cos(draggedLog.rotation[1]) * 4],
              [draggedLog.position[0] - Math.sin(draggedLog.rotation[1]) * 4, draggedLog.position[2] - Math.cos(draggedLog.rotation[1]) * 4],
            ];
            let isMudded = false;
            for (const [x, z] of checkPoints) {
              const h = getTerrainHeight(x, z);
              const baseH = getBaseTerrainHeight(x, z);
              if (h - baseH > 0.1) {
                isMudded = true;
                break;
              }
            }
            if (isMudded) {
               state.setLogMudded(draggedLog.id, true);
            }
            collected = true;
        } else {
          for (const log of state.draggableLogs) {
            if (log.isMudded && !log.isDragged) continue; 
            if (log.rotation[0] < Math.PI / 2 - 0.1) continue; // Cannot pick up logs that are still falling
            
            const logVec = new THREE.Vector3(...log.position);
            if (playerVec.distanceTo(logVec) < INTERACTION_DISTANCE + 6) {
               state.toggleDragLog(log.id, true);
               soundEngine.playChop();
               collected = true;
               break;
            }
          }
        }
      }

      if (!collected) {
        for (let cx = chunkX - 1; cx <= chunkX + 1; cx++) {
          for (let cz = chunkZ - 1; cz <= chunkZ + 1; cz++) {
            const trees = generateTreesForChunk(cx, cz);
            for (const tree of trees) {
              const treeVec = new THREE.Vector3(...tree.position);
              const isBig = tree.type === 'big';
              const interactionDist = isBig ? INTERACTION_DISTANCE + 1 : INTERACTION_DISTANCE;
              
              if (playerVec.distanceTo(treeVec) < interactionDist) {
                if (tree.type === 'lily' || tree.type === 'cattail' || tree.type === 'sapling') {
                  state.eatSnack(tree.id, `${cx},${cz}`);
                  state.spawnParticles([tree.position[0], tree.position[1] + 0.5, tree.position[2]], tree.type === 'sapling' ? '#8b4513' : '#2ecc71');
                  soundEngine.playSplash();
                  collected = true;
                  break;
                } else {
                  const maxSticks = isBig ? 12 : 3;
                  const sticks = woodEngine.getSticks(tree.id, isBig);
                  if (sticks > 0) {
                    state.chopTree(tree.id, isBig, `${cx},${cz}`);
                    state.addInventory('stick', 1);
                    state.triggerAction('gather', 'stick');
                    state.spawnParticles([tree.position[0], tree.position[1] + 0.5, tree.position[2]], '#D2B48C');
                    soundEngine.playChop();
                    
                    if (isBig && sticks === 1) {
                      const dx = tree.position[0] - playerVec.x;
                      const dz = tree.position[2] - playerVec.z;
                      const fallYaw = Math.atan2(dx, dz);
                      state.addDraggableLog([tree.position[0], tree.position[1] + 9.1, tree.position[2]], [0.01, fallYaw, 0]);
                      soundEngine.playFall();
                    }
                    
                    collected = true;
                    break;
                  }
                }
              }
            }
            if (collected) break;
          }
          if (collected) break;
        }
      }

      if (!collected) {
        for (let di = 0; di < coastalDriftwoodPositions.length; di++) {
          const [dx, dy, dz] = coastalDriftwoodPositions[di];
          const dSq = (playerVec.x - dx) * (playerVec.x - dx) + (playerVec.z - dz) * (playerVec.z - dz);
          if (dSq <= 3.5 * 3.5) {
            state.addInventory('stick', 2);
            state.triggerAction('gather', 'stick');
            state.spawnParticles([dx, dy + 0.35, dz], '#9a8770');
            soundEngine.playChop();
            collected = true;
            break;
          }
        }
      }

      const distance = 2;
      const dx = Math.sin(state.playerRotation + Math.PI) * distance;
      const dz = Math.cos(state.playerRotation + Math.PI) * distance;
      const digX = playerVec.x + dx;
      const digZ = playerVec.z + dz;

      if (!collected && canGatherMud(digX, digZ)) {
        state.modifyTerrain(digX, digZ, -0.5, 3.0);
        gatherMud(digX, digZ);
        state.addInventory('mud', 1);
        state.triggerAction('gather', 'mud');
        soundEngine.playSplash();
      }
    } else if (code === 'KeyF' || code === 'KeyG') {
      const type: BlockType = code === 'KeyF' ? 'stick' : 'mud';
      
      if (state.removeInventory(type, 1)) {
        const distance = 2;
        const dx = Math.sin(state.playerRotation + Math.PI) * distance;
        const dz = Math.cos(state.playerRotation + Math.PI) * distance;
        
        const placeX = playerVec.x + dx;
        const placeZ = playerVec.z + dz;
        
        if (type === 'mud') {
          let mudAmount = 0.8;
          const currentH = getTerrainHeight(placeX, placeZ);

          // Fast log distance check to account for log displacement, preventing "infilling"
          state.draggableLogs.forEach(log => {
            // Only care about logs resting or nearly resting
            if (log.rotation[0] < Math.PI / 4) return;
            
            // Check center and ends of log for fast proximity
            const checkPoints = [
              [log.position[0], log.position[2]],
              [log.position[0] + Math.sin(log.rotation[1]) * 4, log.position[2] + Math.cos(log.rotation[1]) * 4],
              [log.position[0] - Math.sin(log.rotation[1]) * 4, log.position[2] - Math.cos(log.rotation[1]) * 4],
            ];
            
            let minSqDist = Infinity;
            for (const [x, z] of checkPoints) {
              const sqDist = (x - placeX) ** 2 + (z - placeZ) ** 2;
              if (sqDist < minSqDist) {
                minSqDist = sqDist;
              }
            }

            // If player places mud over this log
            if (minSqDist < 6.25) { // 2.5 radius
              const logTop = log.position[1] + 1.4; // approx log top surface
              if (currentH < logTop) {
                // Ensure the mud pack jumps to the top of the log
                const neededAmount = (logTop - currentH) + 0.2;
                // Clamp jump to a reasonable maximum (4.0) to prevent deep water exploits
                if (neededAmount > mudAmount && neededAmount < 4.0) {
                  mudAmount = neededAmount;
                }
              }
            }
          });

          state.modifyTerrain(placeX, placeZ, mudAmount, 2.5);
          state.triggerAction('place', 'mud');
          soundEngine.playSplash();
          
          state.draggableLogs.forEach(log => {
            const checkPoints = [
              [log.position[0], log.position[2]],
              [log.position[0] + Math.sin(log.rotation[1]) * 4, log.position[2] + Math.cos(log.rotation[1]) * 4],
              [log.position[0] - Math.sin(log.rotation[1]) * 4, log.position[2] - Math.cos(log.rotation[1]) * 4],
            ];
            let isNearMud = false;
            for (const [x, z] of checkPoints) {
              const dx = x - placeX;
              const dz = z - placeZ;
              if (dx * dx + dz * dz < 9) {
                isNearMud = true;
                break;
              }
            }
            if (isNearMud) {
              state.setLogMudded(log.id, true);
              soundEngine.playSplash();
            }
          });
        } else {
          const snapX = Math.round(placeX * 2) / 2;
          const snapZ = Math.round(placeZ * 2) / 2;
          const stickLength = 4.0;
          const halfLen = stickLength / 2;
          const dirX = Math.sin(state.playerRotation + Math.PI);
          const dirZ = Math.cos(state.playerRotation + Math.PI);
          
          const p1x = snapX + dirX * halfLen;
          const p1z = snapZ + dirZ * halfLen;
          const p2x = snapX - dirX * halfLen;
          const p2z = snapZ - dirZ * halfLen;

          const h1 = getTerrainHeight(p1x, p1z);
          const h2 = getTerrainHeight(p2x, p2z);
          
          const dh = h1 - h2;
          const pitch = Math.atan2(dh, stickLength);
          let placeY = (h1 + h2) / 2 + 0.2;

          for (const block of state.placedBlocks) {
            if (block.type === 'stick' && Math.abs(snapX - block.position[0]) < 1.0 && Math.abs(snapZ - block.position[2]) < 1.0) {
              const blockTopY = block.position[1] + 0.4;
              placeY = Math.max(placeY, blockTopY + 0.4);
            }
          }
          
          const placePos: [number, number, number] = [snapX, placeY, snapZ];
          const qPitch = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 + pitch, 0, 0, 'XYZ'));
          const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), state.playerRotation + Math.PI);
          qYaw.multiply(qPitch);
          
          const finalEuler = new THREE.Euler().setFromQuaternion(qYaw, 'XYZ');
          const placeRot: [number, number, number] = [finalEuler.x, finalEuler.y, finalEuler.z];

          state.placeBlock(placePos, placeRot, type);
          state.triggerAction('place', 'stick');
          soundEngine.playChop();
        }
      }
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      handleAction(e.code, e.repeat);
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [handleAction]);

  const actionRepeatTracker = useRef<ActionRepeatTracker>(createActionRepeatTracker());

  useFrame(() => {
    const now = performance.now();
    const state = useGameStore.getState().virtualButtons;
    const fired = stepVirtualActionButtons(state, now, actionRepeatTracker.current);
    for (let i = 0; i < fired.length; i++) {
      handleAction(fired[i].code, fired[i].isRepeat);
    }
  });

  return null;
}
