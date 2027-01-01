export const PEOPLE = {
	office: { id: '1', name: 'Arlo Ashdown', role: 'office', teamIds: [] },
	reception: { id: '10', name: 'Bea Birch', role: 'reception', teamIds: [] },
	trainee: { id: '11', name: 'Cem Cole', role: 'office', teamIds: ['trainees'] }
} as const;
