// test-bugs.ts - File with intentional bugs for testing

function calculateTotal(items) {  // Missing type annotations
    let total = 0;
    for (let i = 0; i <= items.length; i++) {  // Off-by-one error!
        total += items[i].price;  // Will crash on last iteration
    }
    return total;
}

// SQL Injection vulnerability
function getUserData(userId) {
    const query = "SELECT * FROM users WHERE id = " + userId;  // Unsafe!
    return database.query(query);
}

// Hardcoded secret
const API_KEY = "sk_live_1234567890abcdef";  // Security issue!

export { calculateTotal, getUserData };
//TESTING AGAIn
