import { 
  collection, 
  query, 
  getDocs, 
  where, 
  updateDoc, 
  doc,
  getDoc
} from 'firebase/firestore';
import { Order, Restaurant } from '../types';

// Calculates distance between two coordinates in kilometers (Haversine formula)
export function getHaversineDistance(
  coords1: { lat: number; lng: number }, 
  coords2: { lat: number; lng: number }
): number {
  const R = 6371; // Earth radius in km
  const dLat = (coords2.lat - coords1.lat) * Math.PI / 180;
  const dLng = (coords2.lng - coords1.lng) * Math.PI / 180;
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(coords1.lat * Math.PI / 180) * 
    Math.cos(coords2.lat * Math.PI / 180) * 
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Calculates the heading bearing from start to end coordinate (0 to 360 degrees)
export function getBearing(
  start: { lat: number; lng: number }, 
  end: { lat: number; lng: number }
): number {
  const startLat = start.lat * Math.PI / 180;
  const startLng = start.lng * Math.PI / 180;
  const endLat = end.lat * Math.PI / 180;
  const endLng = end.lng * Math.PI / 180;

  const dLng = endLng - startLng;
  const y = Math.sin(dLng) * Math.cos(endLat);
  const x = Math.cos(startLat) * Math.sin(endLat) -
            Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);
  const bearing = Math.atan2(y, x) * 180 / Math.PI;
  return (bearing + 360) % 360;
}

// Calculates the minimum difference between two bearings in degrees
export function getBearingDifference(b1: number, b2: number): number {
  const diff = Math.abs(b1 - b2);
  return diff > 180 ? 360 - diff : diff;
}

interface DriverCandidate {
  driverId: string;
  driverName: string;
  lat: number;
  lng: number;
  distance: number;
}

/**
 * Scans for nearby online drivers and starts the queue request state machine.
 */
export async function findAndQueueDrivers(
  db: any,
  order: Order,
  restaurant: Restaurant | null
): Promise<{ success: boolean; queue: string[]; message: string }> {
  try {
    // 1. Identify Restaurant/Pickup Coordinates
    const restaurantLoc = order.pickupLocation || {
      lat: restaurant?.lat || order.location.lat, // fallback to order dest
      lng: restaurant?.lng || order.location.lng
    };

    if (typeof restaurantLoc.lat !== 'number' || isNaN(restaurantLoc.lat)) {
      return { success: false, queue: [], message: 'Invalid restaurant location' };
    }

    // 2. Fetch all online drivers
    const driversSnapshot = await getDocs(
      query(collection(db, 'driver_locations'), where('status', '==', 'online'))
    );
    const onlineDrivers = driversSnapshot.docs.map(doc => ({
      driverId: doc.id,
      ...doc.data()
    })) as any[];

    if (onlineDrivers.length === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready_for_collection',
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0
      });
      return { success: true, queue: [], message: 'No online drivers found in system' };
    }

    // 3. Filter drivers within 3-5km and tracking (valid coordinates)
    const candidatesWithinRange: DriverCandidate[] = [];
    for (const d of onlineDrivers) {
      if (typeof d.lat !== 'number' || isNaN(d.lat) || typeof d.lng !== 'number' || isNaN(d.lng)) {
        continue; // Driver is online but not actively tracking
      }

      const dist = getHaversineDistance(restaurantLoc, { lat: d.lat, lng: d.lng });
      // "looks for drivers who are within 3-5km of the restaurant" -> we will search up to 5km
      if (dist <= 5) {
        candidatesWithinRange.push({
          driverId: d.driverId || d.id,
          driverName: d.driverName || 'Courier',
          lat: d.lat,
          lng: d.lng,
          distance: dist
        });
      }
    }

    if (candidatesWithinRange.length === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready_for_collection',
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0
      });
      return { success: true, queue: [], message: 'No drivers within 5km radius of restaurant' };
    }

    // Convert straight-line Haversine distance to actual OSM route distance for each driver in range
    for (const c of candidatesWithinRange) {
      try {
        const response = await fetch(
          `https://router.project-osrm.org/route/v1/driving/${c.lng},${c.lat};${restaurantLoc.lng},${restaurantLoc.lat}?overview=false`
        );
        if (response.ok) {
          const data = await response.json();
          if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
            c.distance = data.routes[0].distance / 1000;
          }
        }
      } catch (err) {
        console.warn(`Failed to fetch OSM distance for driver ${c.driverId}:`, err);
      }
    }

    // Check if the order is part of a 3-order batch
    let isThreeOrderBatch = false;
    if (order.batchId) {
      try {
        const batchSnapshot = await getDocs(
          query(collection(db, 'orders'), where('batchId', '==', order.batchId))
        );
        const batchOrdersCount = batchSnapshot.docs.filter(doc => {
          const data = doc.data();
          return data.status !== 'cancelled' && data.status !== 'delivered';
        }).length;
        if (batchOrdersCount === 3) {
          isThreeOrderBatch = true;
        }
      } catch (err) {
        console.error('Error checking batch size:', err);
      }
    }

    // Sort by OSM distance (nearest first)
    candidatesWithinRange.sort((a, b) => a.distance - b.distance);

    // 4. Fetch active deliveries to evaluate direction headings
    const activeOrdersSnapshot = await getDocs(
      query(collection(db, 'orders'), where('status', '==', 'out_for_delivery'))
    );
    const activeOrders = activeOrdersSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    })) as Order[];

    // Calculate heading direction of the new order
    const newOrderBearing = getBearing(restaurantLoc, order.location);

    // Fetch all user profiles for candidates in range to filter based on vehicle type and preferences
    const driverProfiles: Record<string, any> = {};
    for (const c of candidatesWithinRange) {
      try {
        const uDoc = await getDoc(doc(db, 'users', c.driverId));
        if (uDoc.exists()) {
          driverProfiles[c.driverId] = uDoc.data();
        }
      } catch (err) {
        console.error(`Error fetching driver profile for ${c.driverId}:`, err);
      }
    }

    // Filter eligible candidates
    const eligibleCandidates: DriverCandidate[] = [];

    for (const d of candidatesWithinRange) {
      const activeDeliveries = activeOrders.filter(o => o.driverId === d.driverId);
      const activeDeliveriesCount = activeDeliveries.length;
      const dProfile = driverProfiles[d.driverId] || {};

      const isCar = dProfile.vehicleType === 'car';

      if (activeDeliveriesCount > 0) {
        // Batch order assignment (already has active deliveries)

        // Perimeter Constraint: The driver must still be within a 1 km radius/perimeter of the restaurant for another order to pop up and be added to their batch
        if (d.distance > 1) {
          continue;
        }

        // Drop-off Separateness: The drop-off (customer destination) locations of the orders within the batch must be at least a OSM 2.5 km or less away from each other to prevent overlapping drops.
        let dropOffsAtMost25Apart = true;
        for (const actOrder of activeDeliveries) {
          const distBetweenDropoffs = getHaversineDistance(order.location, actOrder.location);
          if (distBetweenDropoffs > 2.5) {
            dropOffsAtMost25Apart = false;
            break;
          }
        }
        if (!dropOffsAtMost25Apart) {
          continue;
        }

        // 3. Heading check: must be heading in the same direction (bearing diff <= 60 degrees)
        let headingSameDirection = true;
        for (const actOrder of activeDeliveries) {
          const activeOrderBearing = getBearing(restaurantLoc, actOrder.location);
          const diff = getBearingDifference(newOrderBearing, activeOrderBearing);
          if (diff > 60) {
            headingSameDirection = false;
            break;
          }
        }
        if (!headingSameDirection) {
          continue;
        }

        // All general batch constraints passed. Now check vehicle-specific preferences.
        if (isCar) {
          const op1 = !!dProfile.prefOption1;
          const op2 = !!dProfile.prefOption2;
          const op3 = !!dProfile.prefOption3;

          // If car is configured with options, any option is eligible since dropOffsAtLeast27Apart check is satisfied
          if (op1 || op2 || op3) {
            eligibleCandidates.push(d);
          } else {
            // Default fallback
            eligibleCandidates.push(d);
          }
        } else {
          // Motorcycle driver eligible for batches that pass general checks
          eligibleCandidates.push(d);
        }

      } else {
        // Single order assignment (driver is currently idle)
        if (isCar) {
          const op1 = !!dProfile.prefOption1;
          const op2 = !!dProfile.prefOption2;
          const op3 = !!dProfile.prefOption3;

          const restaurantPrice = order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);

          if (op1) {
            // Option 1 can receive all types of orders
            eligibleCandidates.push(d);
          } else if (op2) {
            // Option 2: Only eligible for single orders with subtotal 150+ or batched orders where the orders R150.
            if (restaurantPrice >= 150) {
              eligibleCandidates.push(d);
            }
          } else if (op3) {
            // Option 3 only receives batch deliveries (cannot receive a single order when idle)
          } else {
            // Default fallback if no preference is configured
            eligibleCandidates.push(d);
          }
        } else {
          // Motorcycle driver: normal flow
          eligibleCandidates.push(d);
        }
      }
    }

    // Sort default by OSM distance first
    eligibleCandidates.sort((a, b) => a.distance - b.distance);

    // If it is a 3-order batch, prioritize car drivers first (closest first), then bike/motorcycle drivers (closest first)
    if (isThreeOrderBatch) {
      eligibleCandidates.sort((a, b) => {
        const aProfile = driverProfiles[a.driverId] || {};
        const bProfile = driverProfiles[b.driverId] || {};
        const aIsCar = aProfile.vehicleType === 'car';
        const bIsCar = bProfile.vehicleType === 'car';

        if (aIsCar && !bIsCar) return -1;
        if (!aIsCar && bIsCar) return 1;
        return a.distance - b.distance;
      });
    }

    if (eligibleCandidates.length === 0) {
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'ready_for_collection',
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversQueue: [],
        candidateDriversIndex: 0
      });
      return { success: true, queue: [], message: 'Drivers are busy and heading in other directions' };
    }

    // 5. Establish queue and offer to the closest candidate first
    const queue = eligibleCandidates.map(c => c.driverId);
    const primaryCandidate = queue[0];

    await updateDoc(doc(db, 'orders', order.id), {
      status: 'ready_for_collection',
      assignmentCandidateId: primaryCandidate,
      assignmentStatus: 'offered',
      assignmentOfferTime: new Date().toISOString(),
      candidateDriversQueue: queue,
      candidateDriversIndex: 0
    });

    return { 
      success: true, 
      queue, 
      message: `Successfully offered to nearest eligible driver: ${eligibleCandidates[0].driverName} (${eligibleCandidates[0].distance.toFixed(2)}km)` 
    };
  } catch (error) {
    console.error('Error in driver assignment flow:', error);
    return { success: false, queue: [], message: 'Failed to compute driver assignments' };
  }
}

/**
 * Escolates the order offer to the next driver in the queue.
 */
export async function moveToNextDriver(db: any, order: Order): Promise<void> {
  try {
    const queue = order.candidateDriversQueue || [];
    const nextIndex = (order.candidateDriversIndex ?? 0) + 1;

    if (nextIndex < queue.length) {
      const nextDriverId = queue[nextIndex];
      await updateDoc(doc(db, 'orders', order.id), {
        assignmentCandidateId: nextDriverId,
        assignmentStatus: 'offered',
        assignmentOfferTime: new Date().toISOString(),
        candidateDriversIndex: nextIndex
      });
    } else {
      // Out of drivers in the queue
      await updateDoc(doc(db, 'orders', order.id), {
        assignmentCandidateId: null,
        assignmentStatus: 'no_drivers_available',
        candidateDriversIndex: nextIndex
      });
    }
  } catch (error) {
    console.error('Error shifting driver queue:', error);
  }
}
